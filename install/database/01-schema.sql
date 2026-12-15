-- ============================================================================
-- THAMC e-Material — โครงสร้างฐานข้อมูลทั้งหมด (สำหรับติดตั้งระบบใหม่)
-- ----------------------------------------------------------------------------
-- วิธีใช้: Supabase Dashboard → SQL Editor → New query → วางไฟล์นี้ทั้งไฟล์ → Run
--         (รันกับโปรเจกต์ Supabase ที่ "สร้างใหม่ว่าง ๆ" เท่านั้น)
-- รันซ้ำได้ ไม่ลบข้อมูล (ใช้ IF NOT EXISTS ทุกจุด)
-- ตรงกับฐานข้อมูลจริงของระบบ ณ ธันวาคม 2026
-- ============================================================================

create extension if not exists pgcrypto;
create extension if not exists pg_trgm;

-- ── หน่วยงาน / ผู้ใช้ ──────────────────────────────────────────────────────
create table if not exists public.departments (
  id    serial primary key,
  name  text not null unique
);

create table if not exists public.users (
  username    text primary key,
  password    text not null,                 -- pbkdf2_sha256$<iter>$<salt>$<hash>
  name        text not null,
  department  text not null references public.departments(name) on update cascade,
  role        text not null default 'User'
              check (role in ('User', 'Staff', 'Manager', 'Admin')),
  status      text not null default 'active'
              check (status in ('active', 'pending', 'inactive')),
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

-- ── คลังพัสดุ ───────────────────────────────────────────────────────────────
create table if not exists public.inventory (
  id                  bigserial primary key,
  code                text not null unique,
  name                text not null,
  category            text,
  unit                text,
  quantity            integer not null default 0,
  min_quantity        integer not null default 0,
  unit_price          numeric(12,2) not null default 0,
  location            text,
  max_issue_quantity  integer,          -- จำนวนเบิกสูงสุดต่อครั้ง (null = ไม่จำกัด)
  lead_time_days      integer,
  safety_stock        integer,
  avg_daily_usage     numeric,
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now()
);

-- รูปภาพพัสดุ (1:1 กับ inventory) — ไฟล์อยู่ใน bucket catalog-images
create table if not exists public.catalog (
  item_id     bigint primary key references public.inventory(id) on delete cascade,
  image_path  text,
  updated_at  timestamptz not null default now()
);

-- ── ใบเบิก ─────────────────────────────────────────────────────────────────
create table if not exists public.requisitions (
  id                         text primary key,
  date                       date not null,
  purpose                    text,
  requested_by               text not null references public.users(username),
  requestor_name             text not null,
  requestor_department       text not null,
  status                     text not null default 'Pending Manager Approval'
    check (status in ('Pending Manager Approval', 'Pending Stock Approval', 'Partially Completed',
                      'Completed', 'Rejected by Manager', 'Rejected by Stock')),
  manager_approver_username  text references public.users(username),
  manager_approver_name      text,
  manager_approval_status    text,
  manager_approval_date      timestamptz,
  manager_approval_note      text,
  stock_approver_username    text references public.users(username),
  stock_approver_name        text,
  stock_approval_status      text,
  stock_approval_date        timestamptz,
  stock_approval_note        text,
  requisition_pdf_path       text,
  goods_issue_pdf_links      jsonb default '[]'::jsonb,
  created_at                 timestamptz not null default now(),
  updated_at                 timestamptz not null default now()
);

create table if not exists public.requisition_items (
  id                  serial primary key,
  requisition_id      text not null references public.requisitions(id) on delete cascade,
  item_id             bigint not null references public.inventory(id),
  item_name           text not null,
  quantity            integer not null default 0,
  unit                text,
  dispensed_quantity  integer not null default 0,
  unit_price          numeric(12,2) not null default 0,
  total_price         numeric(12,2) generated always as ((dispensed_quantity)::numeric * unit_price) stored,
  is_backordered      boolean not null default false,
  notes_for_item      text default ''
);

-- ── ความเคลื่อนไหวสต๊อก / เลขที่เอกสาร ─────────────────────────────────────
create table if not exists public.transaction_logs (
  transaction_id      text primary key,
  "timestamp"         timestamptz not null default now(),
  type                text not null,
  reference_no        text,
  item_id             bigint references public.inventory(id),
  item_code           text,
  item_name           text,
  quantity_change     integer not null default 0,
  unit                text,
  unit_price          numeric(12,2) default 0,
  value_change        numeric(12,2) default 0,
  new_stock_quantity  integer,
  received_by         text,
  notes               text,
  source              text
);

create table if not exists public.id_counters (
  prefix        text not null,
  year          text not null,
  last_counter  integer not null default 0,
  primary key (prefix, year)
);

-- ── ตั้งค่าระบบ / ประกาศ / Audit ───────────────────────────────────────────
create table if not exists public.app_settings (
  key         text primary key,
  value       jsonb,
  updated_at  timestamptz default now()
);

create table if not exists public.audit_logs (
  id           bigint generated always as identity primary key,
  "timestamp"  timestamptz default now(),
  actor        text,
  actor_name   text,
  actor_role   text,
  action       text,
  entity_type  text,
  entity_id    text,
  detail       text,
  ip_address   text
);

-- ── แชท ────────────────────────────────────────────────────────────────────
create table if not exists public.chat_conversations (
  id                    uuid primary key default gen_random_uuid(),
  kind                  text not null check (kind in ('direct', 'requisition', 'group')),
  direct_key            text unique,
  requisition_id        text unique,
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

create table if not exists public.chat_messages (
  id               bigint generated always as identity primary key,
  conversation_id  uuid not null references public.chat_conversations(id) on delete cascade,
  sender_username  text not null,
  sender_name      text,
  body             text not null check (char_length(body) between 1 and 4000),
  created_at       timestamptz not null default now()
);

-- ── Index ──────────────────────────────────────────────────────────────────
create index if not exists idx_users_department          on public.users (department);
create index if not exists idx_inventory_code            on public.inventory (code);
create index if not exists idx_inventory_category        on public.inventory (category);
create index if not exists idx_inventory_name_trgm       on public.inventory using gin (name gin_trgm_ops);
create index if not exists idx_inventory_code_trgm       on public.inventory using gin (code gin_trgm_ops);
create index if not exists idx_catalog_item_id           on public.catalog (item_id);
create index if not exists idx_requisitions_status       on public.requisitions (status);
create index if not exists idx_requisitions_requested_by on public.requisitions (requested_by);
create index if not exists idx_requisitions_department   on public.requisitions (requestor_department);
create index if not exists idx_requisitions_date         on public.requisitions (date);
create index if not exists idx_requisitions_created_at   on public.requisitions (created_at desc);
create index if not exists idx_req_items_requisition_id  on public.requisition_items (requisition_id);
create index if not exists idx_req_items_item_id         on public.requisition_items (item_id);
create index if not exists idx_req_items_backordered     on public.requisition_items (is_backordered) where is_backordered = true;
create index if not exists idx_txn_item_id               on public.transaction_logs (item_id);
create index if not exists idx_txn_type                  on public.transaction_logs (type);
create index if not exists idx_txn_timestamp             on public.transaction_logs ("timestamp" desc);
create index if not exists idx_txn_reference_no          on public.transaction_logs (reference_no);
create index if not exists idx_audit_timestamp           on public.audit_logs ("timestamp" desc);
create index if not exists idx_audit_actor               on public.audit_logs (actor);
create index if not exists idx_audit_action              on public.audit_logs (action);
create index if not exists chat_members_username_idx     on public.chat_members (username);
create index if not exists chat_messages_conv_idx        on public.chat_messages (conversation_id, id);
create unique index if not exists chat_one_group_room    on public.chat_conversations (kind) where kind = 'group';

-- ── ฟังก์ชันกล่องข้อความแชท (เรียกผ่าน rpc) ───────────────────────────────
create or replace function public.chat_inbox(p_username text, p_staff boolean)
returns table(id uuid, kind text, requisition_id text, direct_key text,
              last_message_at timestamptz, last_message_preview text, last_sender text, unread bigint)
language sql stable
set search_path to 'public'
as $function$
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
$function$;

-- ห้องสนทนารวม (ทุกคนในระบบ) มีได้ห้องเดียว
insert into public.chat_conversations (kind) values ('group')
on conflict (kind) where kind = 'group' do nothing;

-- ── ความปลอดภัย: เปิด RLS แบบ default-deny ทุกตาราง ───────────────────────
-- backend ใช้ service_role key ซึ่งข้าม RLS อยู่แล้ว ส่วน anon/public key จะเข้าถึงตารางตรง ๆ ไม่ได้
alter table public.departments        enable row level security;
alter table public.users              enable row level security;
alter table public.inventory          enable row level security;
alter table public.catalog            enable row level security;
alter table public.requisitions       enable row level security;
alter table public.requisition_items  enable row level security;
alter table public.transaction_logs   enable row level security;
alter table public.id_counters        enable row level security;
alter table public.app_settings       enable row level security;
alter table public.audit_logs         enable row level security;
alter table public.chat_conversations enable row level security;
alter table public.chat_members       enable row level security;
alter table public.chat_messages      enable row level security;

-- สิทธิ์ให้ backend (service_role) เข้าถึงผ่าน Data API
-- จำเป็นสำหรับโปรเจกต์ Supabase ที่สร้างหลัง 30 พ.ค. 2026 ซึ่งตารางใหม่ไม่ถูกเปิดให้ Data API โดยอัตโนมัติแล้ว
grant usage on schema public to service_role;
grant select, insert, update, delete on all tables in schema public to service_role;
grant usage, select on all sequences in schema public to service_role;

revoke execute on function public.chat_inbox(text, boolean) from public, anon, authenticated;
grant  execute on function public.chat_inbox(text, boolean) to service_role;

-- ── ที่เก็บไฟล์ (Storage buckets) ──────────────────────────────────────────
-- catalog-images : รูปพัสดุ (public อ่านได้)   pdfs : ใบเบิก/ใบจ่าย (private ใช้ signed URL)
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types) values
  ('catalog-images', 'catalog-images', true,  5242880,  array['image/jpeg','image/png','image/webp','image/gif']),
  ('pdfs',           'pdfs',           false, 10485760, array['application/pdf','text/html'])
on conflict (id) do nothing;

drop policy if exists public_read_catalog on storage.objects;
create policy public_read_catalog on storage.objects
  for select using (bucket_id = 'catalog-images');

-- ── ตรวจผล ─────────────────────────────────────────────────────────────────
select 'ติดตั้งโครงสร้างฐานข้อมูลเรียบร้อย: ' || count(*) || ' ตาราง' as result
from information_schema.tables
where table_schema = 'public'
  and table_name in ('departments','users','inventory','catalog','requisitions','requisition_items',
                     'transaction_logs','id_counters','app_settings','audit_logs',
                     'chat_conversations','chat_members','chat_messages');
