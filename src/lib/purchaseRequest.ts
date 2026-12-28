// ใบเสนอความต้องการซื้อ / จ้าง / เช่า — กติกาการคิดยอด (ตรงกับ server/modules/purchaseRequests.ts) และแบบฟอร์มสำหรับพิมพ์
import { qrDataUrl } from "./qr";
import type { PurchaseRequest, PurchaseRequestKind, PurchaseRequestVat } from "./api";

export const KINDS: { id: PurchaseRequestKind; label: string }[] = [
  { id: "buy", label: "ซื้อ" }, { id: "hire", label: "จ้าง" }, { id: "rent", label: "เช่า" },
];
export const VAT_MODES: { id: PurchaseRequestVat; label: string }[] = [
  { id: "add", label: "บวกเพิ่ม 7%" }, { id: "included", label: "ราคารวม VAT แล้ว" }, { id: "none", label: "ไม่มี VAT" },
];

const round2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;
export const lineAmount = (quantity: number, unitPrice: number) => round2(quantity * round2(unitPrice));
export function calcTotals(amounts: number[], vatMode: PurchaseRequestVat) {
  const sum = round2(amounts.reduce((s, a) => s + a, 0));
  const total = vatMode === "add" ? round2(sum + round2(sum * 0.07)) : sum;
  const subtotal = vatMode === "included" ? round2(sum / 1.07) : sum;
  return { subtotal, vat: round2(total - subtotal), total };
}

/** วงเงินเกิน 100,000 บาท เสนอกรรมการ 3 คน ไม่เกินเสนอ 1 คน */
export const committeeRoles = (total: number) =>
  total > 100_000 ? ["ประธานกรรมการ", "กรรมการ", "กรรมการและเลขานุการ"] : ["กรรมการ"];

/** สถานะที่แสดงทั้งในรายการใบและหน้าจุดสั่งซื้อ */
export function docStatus(d: PurchaseRequest): { label: string; bg: string; color: string } {
  if (d.status === "cancelled") return { label: "ยกเลิก", bg: "#fee2e2", color: "#b91c1c" };
  switch (d.sap?.status) {
    case "queued": return { label: "รอส่งเข้า SAP", bg: "#e0f2fe", color: "#0369a1" };
    case "sending": return { label: "กำลังสร้างใน SAP", bg: "#e0f2fe", color: "#0369a1" };
    case "failed": return { label: "SAP ไม่รับ", bg: "#ffe4e6", color: "#be123c" };
    case "posted": return { label: `PR ใน SAP ${d.sap.docNum}`, bg: "#d1fae5", color: "#047857" };
    default: return { label: "ร่าง PR", bg: "#ede9fe", color: "#6d28d9" };
  }
}

// ── แบบฟอร์มสำหรับพิมพ์ ─────────────────────────────────────────
const esc = (v: unknown) => String(v ?? "").replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

const LOGO = `<svg class="logo" viewBox="40 50 1195 325" role="img" aria-label="THAMC">
<g fill="#0f6157"><path d="M45 135H228V180H161V370H111V180H45z"/><path d="M250 135H300V228H388V135H438V370H388V270H300V370H250z"/>
<path d="M765 370V135H833L885 292 935 135H1002V370H956V185L902 370H864L811 185V370z"/>
<path d="M1230 212C1222 155 1182 123 1132 123 1068 123 1025 172 1025 247 1025 322 1068 371 1132 371 1185 371 1224 338 1230 278H1182C1177 310 1160 328 1132 328 1093 328 1072 298 1072 247 1072 196 1093 167 1132 167 1159 167 1176 183 1182 212z"/></g>
<path fill="#84141a" d="M597 55 652 188Q590 198 527 228z"/><path fill="#fdc40c" d="M657 203 730 370H460Q540 265 657 203z"/></svg>`;

const CSS = `*{box-sizing:border-box;margin:0;padding:0}
body{font-family:'Sarabun',sans-serif;color:#111;font-size:12.5px;line-height:1.5;background:#fff;-webkit-print-color-adjust:exact;print-color-adjust:exact}
@media screen{html{background:#e2e8f0}body{width:210mm;min-height:297mm;margin:16px auto;padding:10mm;box-shadow:0 2px 16px rgba(15,23,42,.18)}}
.lh{display:flex;align-items:center;gap:14px;padding:2px 18px 10px;border-bottom:1px solid #ddd;margin:0 18px;font-family:'Prompt','Sarabun',sans-serif;color:#84141a;font-size:10px;line-height:1.6}
.logo{width:122px;flex:none}.lh>div{border-left:1px solid #999;padding-left:12px}.lh b{font-size:13px}.lh span{margin-left:10px}
.top{border-top:2px solid #0f172a;margin-top:12px;padding-top:5px;display:flex;align-items:center;gap:14px;min-height:74px}
.top img{width:70px;height:70px;image-rendering:pixelated}.top p{margin:5px 0}
h1{text-align:center;font-size:18px;margin-top:8px}.ref{text-align:center;color:#64748b;font-size:12px;margin-bottom:12px}
.f{display:inline-block;border-bottom:1.5px dotted #333;text-align:center;font-weight:700;padding:0 10px;min-width:120px}
.row{margin:5px 0}.box{display:inline-block;width:12px;height:12px;border:1px solid #222;margin:0 5px 0 10px;vertical-align:-1.5px;line-height:10px;font-size:11px;text-align:center}
table{width:100%;border-collapse:collapse}th,td{border:1px solid #222;padding:4px 7px;vertical-align:top}
.items{margin-top:12px}.items th{background:#f4f2f2;vertical-align:middle;line-height:1.35}.items td{height:23px}.items small{color:#64748b;font-size:10.5px}
thead{display:table-header-group}tr{break-inside:avoid}.c{text-align:center}.r{text-align:right;white-space:nowrap}
.items,.sum{width:calc(100% - 1px)}
.sum{margin-top:10px;break-inside:avoid}.sum td{padding:5px 8px}.note{width:62%;white-space:pre-wrap}.tot td{font-weight:700}
.keep{break-inside:avoid}.com{margin:16px 0 4px}
.cm{display:flex;align-items:flex-end;gap:8px;margin:6px 0 6px 20px}.cm .n{width:12px}.cm .f{width:38%;min-height:20px}.cm .ro{flex:1}.cm .sg{width:150px;display:flex;gap:4px}.cm .sg i,.dots{flex:1;border-bottom:1.5px dotted #333}
.hint{color:#64748b;font-size:10.5px}.end{margin:14px 0 20px 26px}
.sign{display:flex;gap:34px;text-align:center}.sign>div{flex:1}.sign .dots{height:34px;margin-bottom:6px}.sign .hint{line-height:1.8}.gap{display:inline-block;width:110px}
.stamp{position:fixed;top:42%;left:0;right:0;text-align:center;font-size:84px;font-weight:700;color:rgba(185,28,28,.16);transform:rotate(-24deg);pointer-events:none}
.prt{position:fixed;top:10px;right:10px;z-index:2}.prt button{font:600 13px 'Sarabun',sans-serif;padding:8px 14px;border:none;border-radius:6px;cursor:pointer;margin-left:6px}
.b1{background:#1f6b46;color:#fff}.b2{background:#cbd5e1}@media print{.prt{display:none}}`;

const PAGE_CSS = `@page{size:A4 portrait;margin:1cm 1cm 1.4cm;@bottom-center{content:"หน้า " counter(page) " / " counter(pages);font-family:Sarabun,sans-serif;font-size:10px;color:#64748b}}`;

// อยู่ก่อนลิงก์ฟอนต์ เพื่อให้หน้าพิมพ์ยังเปิดเองใน 5 วินาทีแม้โหลดฟอนต์ไม่ได้
const PRINT_SCRIPT = `var done=0;function go(){if(done)return;done=1;setTimeout(function(){window.print();},250);}
setTimeout(go,5000);window.onload=function(){document.fonts&&document.fonts.ready?document.fonts.ready.then(go):go();};`;

/** สร้าง HTML ของเอกสาร (qr = data URL หรือว่างถ้าสร้างไม่ได้) */
function documentHtml(d: PurchaseRequest, qr: string): string {
  const numbers = [...d.items.flatMap((i) => [i.unitPrice, i.amount]), d.subtotal, d.vat, d.total];
  const digits = numbers.every(Number.isInteger) ? 0 : 2; // มีสตางค์สักช่อง = แสดงทศนิยมให้ตรงกันทั้งใบ
  const money = (n: number) => n.toLocaleString("en-US", { minimumFractionDigits: digits, maximumFractionDigits: digits });
  const qty = (n: number) => n.toLocaleString("en-US", { maximumFractionDigits: 2 });
  const kind = KINDS.find((k) => k.id === d.kind)!.label;
  const date = new Date(d.docDate + "T00:00:00").toLocaleDateString("th-TH-u-ca-buddhist", { day: "numeric", month: "long", year: "numeric" });
  const rows = d.items.map((i, n) => `<tr><td class="c">${n + 1}</td><td>${esc(i.name)}<br><small>${esc(i.code)}</small></td><td class="c">${i.monthlyUsage ? qty(i.monthlyUsage) : "-"}</td><td class="c">${qty(i.quantity)} ${esc(i.unit)}</td><td class="r">${money(i.unitPrice)}</td><td class="r">${money(i.amount)}</td></tr>`).join("");
  const blanks = "<tr><td></td><td></td><td></td><td></td><td></td><td></td></tr>".repeat(Math.max(0, 4 - d.items.length));
  const roles = committeeRoles(d.total);
  const signer = (name: string, role: string) => `<div>(ลงชื่อ)<div class="dots"></div>( ${name ? `<b>${esc(name)}</b>` : '<span class="gap"></span>'} )<div class="hint">${role}<br>ตำแหน่ง ....................</div></div>`;
  return `<!doctype html><html lang="th"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(d.id)} ใบเสนอความต้องการ${kind}</title>
<script>${PRINT_SCRIPT}<\/script>
<link href="https://fonts.googleapis.com/css2?family=Prompt:wght@400;700&family=Sarabun:wght@400;600;700&display=swap" rel="stylesheet">
<style>${PAGE_CSS}${CSS}</style></head><body>
<div class="prt"><button class="b2" onclick="window.close()">ปิด</button><button class="b1" onclick="window.print()">พิมพ์ / บันทึก PDF</button></div>
${d.status === "cancelled" ? '<div class="stamp">ยกเลิก</div>' : ""}
<div class="lh">${LOGO}<div><b>ศูนย์การแพทย์ธรรมศาสตร์</b><span>โรงพยาบาลธรรมศาสตร์เฉลิมพระเกียรติ</span><br>95 หมู่ 8 ถนนพหลโยธิน ตำบลคลองหนึ่ง อำเภอคลองหลวง จังหวัดปทุมธานี 12120<br>โทร. 0 2078 0050<span>เลขประจำตัวผู้เสียภาษี 0994000160861</span><br>thamcprocurement@gmail.com<span>www.tham-c.com</span></div></div>
<div class="top">${qr ? `<img src="${qr}" alt="QR ${esc(d.id)}">` : ""}<div><p>ที่ <b>${esc(d.id)}</b></p><p>วันที่ ${date}</p></div></div>
<h1>ใบเสนอความต้องการซื้อ / จ้าง / เช่า</h1>
<div class="ref">เลขที่ ${esc(d.id)}${d.budgetRef ? ` (อ้างอิงงบ ${esc(d.budgetRef)})` : ""}</div>
<div class="row">ที่ <span class="f">${esc(d.id)}</span></div>
<div class="row">เรื่อง ขอเสนอความต้องการ${KINDS.map((k) => `<span class="box">${k.id === d.kind ? "✓" : ""}</span>${k.label}`).join("")}</div>
<div class="row">เรียน หัวหน้าเจ้าหน้าที่พัสดุ (ผ่านงานจัดซื้อและคลังพัสดุ ฝ่ายการเงินและบัญชี)</div>
<div class="row" style="text-indent:26px">ด้วย <span class="f" style="text-indent:0">${esc(d.department)}</span> โทร <span class="f" style="text-indent:0">${esc(d.phone) || "&nbsp;"}</span> มีความประสงค์ขอเสนอความต้องการ (${kind}) พัสดุ ตามรายการดังต่อไปนี้</div>
<table class="items"><thead><tr><th style="width:7%">ลำดับที่</th><th>รายการเสนอความต้องการ</th><th style="width:13%">อัตราการใช้<br>ต่อเดือน</th><th style="width:13%">จำนวน</th><th style="width:13%">ราคาต่อหน่วย</th><th style="width:15%">ราคารวมทั้งสิ้น</th></tr></thead><tbody>${rows}${blanks}</tbody></table>
<table class="sum"><tr><td class="note" rowspan="3"><b>หมายเหตุ :</b> (ชี้แจงเหตุผลที่ต้องการ${kind}) ${esc(d.note)}</td><td>มูลค่าพัสดุ</td><td class="r" style="width:15%">${money(d.subtotal)}</td></tr><tr><td>ภาษีมูลค่าเพิ่ม${d.vatMode === "none" ? "" : " 7%"}</td><td class="r">${d.vatMode === "none" ? "-" : money(d.vat)}</td></tr><tr class="tot"><td>รวมเป็นเงินทั้งสิ้น</td><td class="r">${money(d.total)}</td></tr></table>
<div class="keep"><div class="com">และขอเสนอชื่อกรรมการตรวจรับดังนี้</div>
${roles.map((r, i) => `<div class="cm"><span class="n">${i + 1}</span><span class="f">${esc(d.committee[i] || "")}</span><span class="ro">${r}</span><span class="sg">ลงชื่อ <i></i></span></div>`).join("")}
<div class="hint">หมายเหตุ (วงเงินไม่เกิน 100,000 บาท เสนอกรรมการ 1 คน, วงเงินเกิน 100,000 บาท เสนอกรรมการ 3 คน)</div>
<div class="end">จึงเรียนมาเพื่อโปรดพิจารณาให้ดำเนินการจัดซื้อ / จ้าง ตามรายการดังกล่าวด้วย จักขอบพระคุณยิ่ง</div>
<div class="sign">${signer(d.createdByName, "ผู้เสนอความต้องการ")}${signer("", "หัวหน้างาน")}${signer("", "เจ้าหน้าที่พัสดุ")}</div></div></body></html>`;
}

/** เปิดหน้าต่างเอกสารไว้ก่อน (ต้องเรียกทันทีที่ผู้ใช้กด ไม่เช่นนั้นเบราว์เซอร์บล็อก) — คืน null ถ้าถูกบล็อก */
export function openDocumentWindow(): Window | null {
  const w = window.open("", "_blank");
  w?.document.write('<!doctype html><meta charset="utf-8"><title>กำลังเตรียมเอกสาร…</title><body style="font-family:sans-serif;padding:24px">กำลังเตรียมเอกสาร…</body>');
  return w;
}

/** แสดงเอกสารในหน้าต่างที่เปิดไว้ แล้วเปิดหน้าพิมพ์ */
export async function showDocument(w: Window, d: PurchaseRequest) {
  const qr = await qrDataUrl(d.id, 210).catch(() => ""); // สร้าง QR ไม่ได้ ยังพิมพ์เอกสารได้
  if (w.closed) return;
  w.document.open();
  w.document.write(documentHtml(d, qr));
  w.document.close();
}
