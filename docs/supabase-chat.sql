-- ระบบสนทนา (แชท) ภายในระบบ THAMC e-Material
-- รันใน Supabase Dashboard -> SQL Editor เพียงครั้งเดียว (เพิ่มตารางใหม่เท่านั้น ไม่แตะตารางเดิม)
--
--   chat_conversations : ห้องสนทนา  kind = 'direct' (ตัวต่อตัว) | 'requisition' (ผูกกับใบเบิก) | 'group' (ห้องสนทนาใหญ่ ทุกคน)
--   chat_members       : สมาชิกของห้อง + เวลาที่อ่านล่าสุด (ใช้นับข้อความที่ยังไม่อ่าน)
--   chat_messages      : ข้อความ

create table if not exists public.chat_conversations (
  id                    uuid primary key default gen_random_uuid(),
  kind                  text not null check (kind in ('direct', 'requisition', 'group')),
  direct_key            text unique,               -- 'userA|userB' (เรียงตามตัวอักษร) สำหรับแชทตัวต่อตัว
  requisition_id        text unique,               -- เลขที่ใบเบิก สำหรับห้องของใบเบิก
  created_at            timestamptz not null default now(),
  last_message_at       timestamptz,
  last_message_preview  text,
  last_sender           text
);

create table if not exists public.chat_members (
  conversation_id  uuid not null references public.chat_conversations(id) on delete cascade,
  username         text not null,
  last_read_at     timestamptz not null default now(),
  joined_at        timestamptz not null default now(),
  primary key (conversation_id, username)
);
create index if not exists chat_members_username_idx on public.chat_members (username);

create table if not exists public.chat_messages (
  id               bigint generated always as identity primary key,
  conversation_id  uuid not null references public.chat_conversations(id) on delete cascade,
  sender_username  text not null,
  sender_name      text,
  body             text not null check (char_length(body) between 1 and 4000),
  created_at       timestamptz not null default now()
);
create index if not exists chat_messages_conv_idx on public.chat_messages (conversation_id, id);

-- backend ใช้ service_role (ข้าม RLS) — เปิด RLS แบบ default-deny เพื่อกัน client แตะตรง
-- ห้องสนทนาใหญ่ (ทุกคนในระบบ) มีได้ห้องเดียว
create unique index if not exists chat_one_group_room on public.chat_conversations (kind) where kind = 'group';
insert into public.chat_conversations (kind) values ('group') on conflict (kind) where kind = 'group' do nothing;

alter table public.chat_conversations enable row level security;
alter table public.chat_members enable row level security;
alter table public.chat_messages enable row level security;

-- กล่องข้อความของผู้ใช้ 1 คน พร้อมจำนวนที่ยังไม่อ่าน (เรียกครั้งเดียว ประหยัด CPU ฝั่ง Worker)
--   p_staff = true  → เห็นห้องใบเบิกทุกห้องด้วย (Admin / Manager / Staff)
create or replace function public.chat_inbox(p_username text, p_staff boolean)
returns table (
  id uuid, kind text, requisition_id text, direct_key text,
  last_message_at timestamptz, last_message_preview text, last_sender text,
  unread bigint
)
language sql stable
set search_path = public
as $$
  with mine as (
    select c.*, m.last_read_at
    from chat_conversations c
    left join chat_members m on m.conversation_id = c.id and m.username = p_username
    where m.username is not null
       or c.kind = 'group'
       or (c.kind = 'direct' and p_username = any (string_to_array(c.direct_key, '|')))
       or (p_staff and c.kind = 'requisition')
       or (c.kind = 'requisition' and exists (
            select 1 from requisitions r where r.id = c.requisition_id and r.requested_by = p_username))
  )
  select mine.id, mine.kind, mine.requisition_id, mine.direct_key,
         mine.last_message_at, mine.last_message_preview, mine.last_sender,
         (select count(*) from chat_messages msg
           where msg.conversation_id = mine.id
             and msg.sender_username <> p_username
             and msg.created_at > coalesce(mine.last_read_at, '-infinity'::timestamptz)) as unread
  from mine
  where mine.last_message_at is not null or mine.kind = 'group'
  order by (mine.kind = 'group') desc, mine.last_message_at desc nulls last
  limit 200;
$$;

revoke all on function public.chat_inbox(text, boolean) from public, anon, authenticated;
grant execute on function public.chat_inbox(text, boolean) to service_role;

-- ── อัปเกรดจากเวอร์ชันแรก (ถ้าเคยรันไฟล์นี้ก่อนมีห้องสนทนาใหญ่) ─────────────
-- alter table public.chat_conversations drop constraint if exists chat_conversations_kind_check;
-- alter table public.chat_conversations add constraint chat_conversations_kind_check check (kind in ('direct', 'requisition', 'group'));
-- แล้วรันส่วน "ห้องสนทนาใหญ่" และ create or replace function chat_inbox ด้านบนซ้ำ
