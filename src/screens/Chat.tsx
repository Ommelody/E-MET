import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { MessageCircle, Search, Plus, Send, ArrowLeft, FileText, Loader2, Users } from "lucide-react";
import { chatApi } from "../lib/api";
import { statusLabel, STATUS_STYLES } from "../lib/format";
import { Badge, Modal, inputClass, useToast } from "../ui";
import type { User } from "../types";

export type ChatTarget = { kind: "requisition"; id: string } | { kind: "direct"; username: string } | { kind: "group" } | null;

const INBOX_POLL_MS = 10_000;
const MESSAGES_POLL_MS = 4_000;
const ROLE_LABEL: Record<string, string> = { Admin: "ผู้ดูแลระบบ", Manager: "หัวหน้างาน", Staff: "เจ้าหน้าที่พัสดุ", User: "ผู้ใช้งาน" };

/** เรียกซ้ำทุก ms มิลลิวินาที เฉพาะตอนที่แท็บเบราว์เซอร์เปิดอยู่ */
function useVisiblePolling(fn: () => void, ms: number, deps: any[]) {
  useEffect(() => {
    const tick = () => { if (document.visibilityState === "visible") fn(); };
    const t = window.setInterval(tick, ms);
    const onVis = () => { if (document.visibilityState === "visible") fn(); };
    document.addEventListener("visibilitychange", onVis);
    return () => { window.clearInterval(t); document.removeEventListener("visibilitychange", onVis); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
}

const timeShort = (iso?: string) => {
  if (!iso) return "";
  const d = new Date(iso);
  const now = new Date();
  if (d.toDateString() === now.toDateString()) return d.toLocaleTimeString("th-TH", { hour: "2-digit", minute: "2-digit" });
  const y = new Date(now); y.setDate(now.getDate() - 1);
  if (d.toDateString() === y.toDateString()) return "เมื่อวาน";
  return d.toLocaleDateString("th-TH", { day: "numeric", month: "short" });
};
const dayLabel = (iso: string) => {
  const d = new Date(iso);
  const now = new Date();
  if (d.toDateString() === now.toDateString()) return "วันนี้";
  const y = new Date(now); y.setDate(now.getDate() - 1);
  if (d.toDateString() === y.toDateString()) return "เมื่อวาน";
  return d.toLocaleDateString("th-TH", { weekday: "short", day: "numeric", month: "short", year: "numeric" });
};

function Avatar({ conv, size = 40 }: { conv: any; size?: number }) {
  const style = { width: size, height: size };
  if (conv?.kind === "group") {
    return <span style={style} className="flex shrink-0 items-center justify-center rounded-full bg-brand-100 text-brand-700"><Users className="h-[48%] w-[48%]" /></span>;
  }
  if (conv?.kind === "requisition") {
    return <span style={style} className="flex shrink-0 items-center justify-center rounded-full bg-amber-100 text-amber-700"><FileText className="h-[45%] w-[45%]" /></span>;
  }
  const name: string = conv?.other?.name || "?";
  return <span style={style} className="flex shrink-0 items-center justify-center rounded-full bg-brand text-sm font-bold text-white">{name.charAt(0)}</span>;
}

const convTitle = (c: any) => c?.kind === "group" ? "ห้องสนทนาใหญ่" : c?.kind === "requisition" ? `ใบเบิก ${c.requisition?.id}` : c?.other?.name || "";
const convSub = (c: any) => c?.kind === "group" ? "ทุกคนในระบบ" : c?.kind === "requisition"
  ? [c.requisition?.requestorName, c.requisition?.requestorDepartment].filter(Boolean).join(" · ")
  : [ROLE_LABEL[c?.other?.role] || c?.other?.role, c?.other?.department].filter(Boolean).join(" · ");

export default function Chat({ user, target, onTargetHandled, onUnreadChange }: {
  user: User;
  target?: ChatTarget;
  onTargetHandled?: () => void;
  onUnreadChange?: (n: number) => void;
}) {
  const toast = useToast();
  const [inbox, setInbox] = useState<any[] | null>(null);
  const [needsSetup, setNeedsSetup] = useState(false);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [active, setActive] = useState<any | null>(null);
  const [messages, setMessages] = useState<any[]>([]);
  const [loadingMsgs, setLoadingMsgs] = useState(false);
  const [text, setText] = useState("");
  const [sending, setSending] = useState(false);
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState<"all" | "direct" | "requisition">("all");
  const groupEnsured = useRef(false);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [people, setPeople] = useState<any[]>([]);
  const [peopleQ, setPeopleQ] = useState("");
  const listRef = useRef<HTMLDivElement>(null);
  const lastIdRef = useRef<number>(0);
  const activeIdRef = useRef<string | null>(null);
  activeIdRef.current = activeId;

  // ── กล่องข้อความ ──
  const loadInbox = useCallback(() => {
    chatApi.inbox(user).then((rows) => {
      setInbox(rows);
      // ยังไม่มีห้องสนทนาใหญ่ → สร้างครั้งเดียวแล้วโหลดใหม่
      if (!groupEnsured.current && !rows.some((r) => r.kind === "group")) {
        groupEnsured.current = true;
        chatApi.openGroup(user).then(() => loadInboxRef.current()).catch(() => {});
      }
      setNeedsSetup(false);
      onUnreadChange?.(rows.reduce((s, r) => s + (r.id === activeIdRef.current ? 0 : r.unread || 0), 0));
    }).catch((e) => {
      if (/supabase-chat\.sql/.test(e.message)) setNeedsSetup(true);
      setInbox((prev) => prev ?? []);
    });
  }, [user.username]);
  const loadInboxRef = useRef(loadInbox);
  loadInboxRef.current = loadInbox;
  useEffect(loadInbox, [loadInbox]);
  useVisiblePolling(loadInbox, INBOX_POLL_MS, [loadInbox]);

  // ── เปิดห้องจากหน้าอื่น (เช่น ปุ่ม "สนทนา" ในใบเบิก) ──
  useEffect(() => {
    if (!target) return;
    const p = target.kind === "requisition" ? chatApi.openRequisition(user, target.id)
      : target.kind === "group" ? chatApi.openGroup(user) : chatApi.openDirect(user, target.username);
    p.then((r) => setActiveId(r.id)).catch((e) => toast.push({ type: "error", msg: e.message })).finally(() => onTargetHandled?.());
  }, [target]);

  // ── โหลดข้อความของห้องที่เลือก ──
  useEffect(() => {
    setMessages([]);
    setActive(null);
    lastIdRef.current = 0;
    if (!activeId) return;
    setLoadingMsgs(true);
    Promise.all([chatApi.conversation(user, activeId), chatApi.messages(user, activeId)])
      .then(([conv, msgs]) => {
        if (activeIdRef.current !== activeId) return;
        setActive(conv);
        setMessages(msgs);
        lastIdRef.current = msgs.length ? msgs[msgs.length - 1].id : 0;
        // อ่านแล้ว → ล้างตัวเลขของห้องนี้ทันที
        setInbox((prev) => prev?.map((c) => (c.id === activeId ? { ...c, unread: 0 } : c)) ?? prev);
        loadInbox();
      })
      .catch((e) => { toast.push({ type: "error", msg: e.message }); setActiveId(null); })
      .finally(() => setLoadingMsgs(false));
  }, [activeId]);

  const pollMessages = useCallback(() => {
    const id = activeIdRef.current;
    if (!id || loadingMsgs) return;
    chatApi.messages(user, id, lastIdRef.current || undefined).then((rows) => {
      if (activeIdRef.current !== id || !rows.length) return;
      setMessages((prev) => {
        const seen = new Set(prev.map((m) => m.id));
        return [...prev, ...rows.filter((m) => !seen.has(m.id))];
      });
      lastIdRef.current = rows[rows.length - 1].id;
    }).catch(() => { /* เงียบไว้ ลองใหม่รอบหน้า */ });
  }, [user.username, loadingMsgs]);
  useVisiblePolling(pollMessages, MESSAGES_POLL_MS, [pollMessages]);

  // เลื่อนลงล่างสุดเมื่อมีข้อความใหม่
  useEffect(() => {
    const el = listRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [messages.length, activeId]);

  const send = async () => {
    const body = text.trim();
    if (!body || !activeId || sending) return;
    setSending(true);
    try {
      const msg = await chatApi.send(user, activeId, body);
      setText("");
      setMessages((prev) => (prev.some((m) => m.id === msg.id) ? prev : [...prev, msg]));
      lastIdRef.current = Math.max(lastIdRef.current, msg.id);
      loadInbox();
    } catch (e: any) {
      toast.push({ type: "error", msg: e.message });
    } finally {
      setSending(false);
    }
  };

  const openPicker = () => {
    setPickerOpen(true);
    setPeopleQ("");
    if (!people.length) chatApi.users().then(setPeople).catch((e) => toast.push({ type: "error", msg: e.message }));
  };
  const startDirect = async (username: string) => {
    setPickerOpen(false);
    try { const r = await chatApi.openDirect(user, username); setActiveId(r.id); }
    catch (e: any) { toast.push({ type: "error", msg: e.message }); }
  };

  const filteredInbox = useMemo(() => {
    const q = search.trim().toLowerCase();
    const rows = (inbox ?? []).filter((c) => filter === "all" || c.kind === filter);
    if (!q) return rows;
    return rows.filter((c) => [convTitle(c), convSub(c), c.lastMessagePreview, c.requisition?.purpose].join(" ").toLowerCase().includes(q));
  }, [inbox, search, filter]);

  const filteredPeople = useMemo(() => {
    const q = peopleQ.trim().toLowerCase();
    return people.filter((p) => p.username !== user.username && (!q || [p.name, p.username, p.department].join(" ").toLowerCase().includes(q)));
  }, [people, peopleQ, user.username]);

  // ── UI ──
  const ConversationList = (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex items-center gap-2 border-b border-slate-100 p-3">
        <div className="relative flex-1">
          <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
          <input className={inputClass + " py-2 pl-9"} placeholder="ค้นหาการสนทนา" value={search} onChange={(e) => setSearch(e.target.value)} />
        </div>
        <button onClick={openPicker} title="เริ่มแชทส่วนตัว" aria-label="เริ่มแชทส่วนตัว"
          className="flex h-10 w-10 shrink-0 cursor-pointer items-center justify-center rounded-[10px] border-none bg-brand text-white shadow-sm transition hover:bg-brand-600">
          <Plus className="h-5 w-5" />
        </button>
      </div>
      <div className="flex gap-1.5 border-b border-slate-100 px-3 py-2">
        {([["all", "ทั้งหมด"], ["direct", "แชทส่วนตัว"], ["requisition", "ใบเบิก"]] as const).map(([k, label]) => {
          const n = (inbox ?? []).filter((c) => (k === "all" || c.kind === k)).reduce((s, c) => s + (c.unread || 0), 0);
          return (
            <button key={k} onClick={() => setFilter(k)}
              className={`flex cursor-pointer items-center gap-1 rounded-full border-none px-3 py-1 text-xs font-semibold transition ${filter === k ? "bg-brand text-white" : "bg-slate-100 text-slate-600 hover:bg-slate-200"}`}>
              {label}{n > 0 && <span className={`rounded-full px-1.5 text-[10px] ${filter === k ? "bg-white/25" : "bg-rose-500 text-white"}`}>{n > 99 ? "99+" : n}</span>}
            </button>
          );
        })}
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto">
        {inbox === null ? (
          <div className="flex justify-center py-10 text-slate-400"><Loader2 className="h-6 w-6 animate-spin" /></div>
        ) : filteredInbox.length === 0 ? (
          <div className="px-6 py-12 text-center text-sm text-slate-400">
            {search ? "ไม่พบการสนทนาที่ค้นหา" : filter === "requisition" ? "ยังไม่มีห้องสนทนาของใบเบิก เปิดได้จากหน้าประวัติใบเบิก" : "ยังไม่มีการสนทนา กดปุ่ม + เพื่อเริ่มแชทส่วนตัวกับผู้ใช้คนอื่น"}
          </div>
        ) : filteredInbox.map((c) => {
          const on = c.id === activeId;
          return (
            <button key={c.id} onClick={() => setActiveId(c.id)}
              className={`flex w-full cursor-pointer items-center gap-3 border-none px-3 py-3 text-left transition ${on ? "bg-brand-50" : "bg-transparent hover:bg-slate-50"}`}>
              <Avatar conv={c} />
              <div className="min-w-0 flex-1">
                <div className="flex items-baseline justify-between gap-2">
                  <span className={`truncate text-sm ${c.unread ? "font-bold text-slate-800" : "font-semibold text-slate-700"}`}>{convTitle(c)}</span>
                  <span className="shrink-0 text-[11px] text-slate-400">{timeShort(c.lastMessageAt)}</span>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <span className={`truncate text-[12.5px] ${c.unread ? "font-medium text-slate-700" : "text-slate-500"}`}>
                    {!c.lastMessagePreview ? (c.kind === "group" ? "ห้องพูดคุยรวมสำหรับทุกคนในระบบ" : "") : c.lastSender && c.lastSender === user.name ? "คุณ: " : c.kind !== "direct" && c.lastSender ? `${c.lastSender}: ` : ""}{c.lastMessagePreview}
                  </span>
                  {c.unread > 0 && <span className="flex h-5 min-w-5 shrink-0 items-center justify-center rounded-full bg-rose-500 px-1.5 text-[11px] font-bold text-white">{c.unread > 99 ? "99+" : c.unread}</span>}
                </div>
              </div>
            </button>
          );
        })}
      </div>
    </div>
  );

  const groups: { day: string; items: any[] }[] = [];
  for (const m of messages) {
    const day = dayLabel(m.createdAt);
    if (!groups.length || groups[groups.length - 1].day !== day) groups.push({ day, items: [] });
    groups[groups.length - 1].items.push(m);
  }
  const isGroup = active?.kind === "requisition" || active?.kind === "group";

  const ConversationView = !activeId ? (
    <div className="flex h-full flex-col items-center justify-center gap-3 p-8 text-center">
      <div className="flex h-16 w-16 items-center justify-center rounded-2xl bg-brand-50 text-brand"><MessageCircle className="h-8 w-8" /></div>
      <div className="text-base font-semibold text-slate-700">เลือกการสนทนา</div>
      <div className="max-w-xs text-sm text-slate-400">เลือกห้องสนทนาใหญ่เพื่อคุยกับทุกคน หรือกดปุ่ม + เพื่อเริ่มแชทส่วนตัว ส่วนเรื่องใบเบิก กดปุ่ม “สนทนา” ในหน้ารายละเอียดใบเบิกได้เลย</div>
    </div>
  ) : (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex items-center gap-3 border-b border-slate-100 px-3 py-2.5 sm:px-4">
        <button onClick={() => setActiveId(null)} aria-label="กลับ" className="flex h-9 w-9 shrink-0 cursor-pointer items-center justify-center rounded-[10px] border-none bg-transparent text-slate-500 hover:bg-slate-100 md:hidden"><ArrowLeft className="h-5 w-5" /></button>
        {active ? (
          <>
            <Avatar conv={active} size={38} />
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-2">
                <span className="truncate text-[15px] font-bold text-slate-800">{convTitle(active)}</span>
                {active.kind === "requisition" && active.requisition?.status && (
                  <span className="shrink-0 whitespace-nowrap"><Badge bg={STATUS_STYLES[active.requisition.status]?.bg || "#f1f5f9"} color={STATUS_STYLES[active.requisition.status]?.color || "#475569"}>{statusLabel(active.requisition.status)}</Badge></span>
                )}
              </div>
              <div className="truncate text-xs text-slate-500">
                {active.kind === "group" ? <><Users className="mr-1 inline h-3 w-3" />ทุกคนในระบบ THAMC e-Material</> : isGroup ? <><Users className="mr-1 inline h-3 w-3" />ผู้เบิก + เจ้าหน้าที่พัสดุ/หัวหน้างาน{active.requisition?.purpose ? ` · ${active.requisition.purpose}` : ""}</> : convSub(active)}
              </div>
            </div>
          </>
        ) : <div className="h-[38px]" />}
      </div>

      <div ref={listRef} className="min-h-0 flex-1 overflow-y-auto bg-slate-50/60 px-3 py-4 sm:px-5">
        {loadingMsgs ? (
          <div className="flex justify-center py-10 text-slate-400"><Loader2 className="h-6 w-6 animate-spin" /></div>
        ) : messages.length === 0 ? (
          <div className="py-12 text-center text-sm text-slate-400">ยังไม่มีข้อความ เริ่มพิมพ์ทักทายได้เลย</div>
        ) : groups.map((g) => (
          <div key={g.day}>
            <div className="my-3 flex justify-center"><span className="rounded-full bg-white px-3 py-1 text-[11px] text-slate-400 shadow-sm">{g.day}</span></div>
            {g.items.map((m, i) => {
              const mine = m.sender === user.username;
              const prev = g.items[i - 1];
              const showName = !mine && isGroup && (!prev || prev.sender !== m.sender);
              return (
                <div key={m.id} className={`mb-1.5 flex ${mine ? "justify-end" : "justify-start"}`}>
                  <div className={`flex max-w-[82%] flex-col sm:max-w-[70%] ${mine ? "items-end" : "items-start"}`}>
                    {showName && <span className="mb-0.5 ml-1 text-[11px] font-semibold text-slate-500">{m.senderName}</span>}
                    <div className={`flex items-end gap-1.5 ${mine ? "flex-row-reverse" : ""}`}>
                      <div className={`whitespace-pre-wrap break-words rounded-2xl px-3.5 py-2 text-sm leading-relaxed ${mine ? "rounded-br-md bg-brand text-white" : "rounded-bl-md border border-slate-200/80 bg-white text-slate-700"}`}>{m.body}</div>
                      <span className="shrink-0 pb-0.5 text-[10px] text-slate-400">{new Date(m.createdAt).toLocaleTimeString("th-TH", { hour: "2-digit", minute: "2-digit" })}</span>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        ))}
      </div>

      <div className="flex items-end gap-2 border-t border-slate-100 bg-white p-3">
        <textarea
          rows={1}
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey && !(e.nativeEvent as any).isComposing) { e.preventDefault(); send(); }
          }}
          placeholder="พิมพ์ข้อความ…"
          title="Enter = ส่ง, Shift+Enter = ขึ้นบรรทัดใหม่"
          maxLength={4000}
          className={inputClass + " max-h-32 min-h-[42px] resize-none"}
          style={{ height: Math.min(128, 42 + (text.split("\n").length - 1) * 20) }}
        />
        <button onClick={send} disabled={!text.trim() || sending} aria-label="ส่ง"
          className="flex h-[42px] w-[42px] shrink-0 cursor-pointer items-center justify-center rounded-[10px] border-none bg-brand text-white shadow-sm transition hover:bg-brand-600 disabled:cursor-not-allowed disabled:opacity-50">
          {sending ? <Loader2 className="h-5 w-5 animate-spin" /> : <Send className="h-5 w-5" />}
        </button>
      </div>
    </div>
  );

  return (
    <div>
      {needsSetup && (
        <div className="mb-4 rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-800">
          ระบบสนทนายังไม่พร้อมใช้งาน — ผู้ดูแลระบบต้องรัน SQL ในไฟล์ <code>docs/supabase-chat.sql</code> ก่อน
        </div>
      )}
      <div className="flex h-[calc(100dvh-170px)] min-h-[460px] overflow-hidden rounded-2xl border border-slate-200/70 bg-white shadow-[0_1px_3px_rgba(15,23,42,.04)] lg:h-[calc(100dvh-130px)]">
        <div className={`w-full shrink-0 border-r border-slate-100 md:block md:w-[320px] ${activeId ? "hidden" : "block"}`}>{ConversationList}</div>
        <div className={`min-w-0 flex-1 md:block ${activeId ? "block" : "hidden"}`}>{ConversationView}</div>
      </div>

      <Modal open={pickerOpen} onClose={() => setPickerOpen(false)} title="เริ่มแชทส่วนตัว">
        <div>
          <div className="relative mb-3">
            <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <input autoFocus className={inputClass + " pl-9"} placeholder="ค้นหาชื่อ / หน่วยงาน" value={peopleQ} onChange={(e) => setPeopleQ(e.target.value)} />
          </div>
          <div className="max-h-[55vh] overflow-y-auto">
            {!people.length ? (
              <div className="flex justify-center py-8 text-slate-400"><Loader2 className="h-6 w-6 animate-spin" /></div>
            ) : filteredPeople.length === 0 ? (
              <div className="py-8 text-center text-sm text-slate-400">ไม่พบผู้ใช้</div>
            ) : filteredPeople.map((p) => (
              <button key={p.username} onClick={() => startDirect(p.username)}
                className="flex w-full cursor-pointer items-center gap-3 rounded-xl border-none bg-transparent px-2 py-2.5 text-left transition hover:bg-brand-50">
                <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-brand text-sm font-bold text-white">{(p.name || "?").charAt(0)}</span>
                <div className="min-w-0">
                  <div className="truncate text-sm font-semibold text-slate-700">{p.name}</div>
                  <div className="truncate text-xs text-slate-500">{[ROLE_LABEL[p.role] || p.role, p.department].filter(Boolean).join(" · ")}</div>
                </div>
              </button>
            ))}
          </div>
        </div>
      </Modal>
    </div>
  );
}
