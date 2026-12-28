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
  is_active           boolean not null default true,  -- false = Inactive (เบิกใหม่ไม่ได้ ไม่นับในรายการต้องสั่งซื้อ)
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

-- ── ใบรับสินค้าจาก SAP (เหมือน docs/supabase-sap-receipts.sql) ────────────────
-- 1 แถว = 1 บรรทัดของใบรับสินค้าใน SAP  ห้ามซ้ำด้วย (company, doc_entry, line_num)
create table if not exists public.sap_receipt_lines (
  id                bigint generated always as identity primary key,
  company           text not null,
  doc_entry         integer not null,
  line_num          integer not null,
  doc_num           integer not null,
  doc_date          date not null,
  vendor_name       text not null default '',
  vendor_ref        text not null default '',           -- เลขที่ใบส่งของของผู้ขาย
  warehouse         text not null,
  item_code         text not null,
  item_name         text not null default '',
  sap_unit          text not null default '',
  sap_quantity      numeric not null,                   -- จำนวนรับ หน่วยนับคลังของ SAP
  returned_quantity numeric not null default 0,         -- จำนวนที่คืนผู้ขายแล้ว
  canceled          boolean not null default false,
  net_quantity      numeric generated always as
                      (case when canceled then 0 else greatest(sap_quantity - returned_quantity, 0) end) stored,
  -- ส่วนของ E-MET
  status            text not null default 'pending' check (status in ('pending', 'received', 'skipped')),
  posted_net        numeric not null default 0,         -- net_quantity ตอนที่บวกสต๊อกครั้งล่าสุด
  received_quantity integer not null default 0,         -- จำนวนที่อยู่ในสต๊อก E-MET จากบรรทัดนี้ (หน่วยของ E-MET)
  unit_factor       numeric,                            -- 1 หน่วย SAP = กี่หน่วย E-MET
  item_id           bigint references public.inventory(id),
  handled_by        text,
  handled_at        timestamptz,
  note              text not null default '',
  -- มีเรื่องให้เจ้าหน้าที่ทำ: รอรับ หรือรับแล้วแต่ SAP ยกเลิก/คืน/แก้ภายหลัง
  is_open           boolean generated always as (
                      case status
                        when 'pending'  then not canceled and sap_quantity > returned_quantity
                        when 'received' then posted_net <> (case when canceled then 0 else greatest(sap_quantity - returned_quantity, 0) end)
                        else false
                      end) stored,
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now(),
  unique (company, doc_entry, line_num)
);
create index if not exists idx_sap_receipt_open    on public.sap_receipt_lines (doc_date) where is_open;
create index if not exists idx_sap_receipt_handled on public.sap_receipt_lines (handled_at desc) where handled_at is not null;

alter table public.sap_receipt_lines enable row level security;
grant select, insert, update, delete on public.sap_receipt_lines to service_role;

-- รับข้อมูลจากโปรแกรมตัวกลาง: เพิ่มบรรทัดใหม่ และอัปเดตเฉพาะบรรทัดที่ SAP เปลี่ยน  ไม่แตะสต๊อก
create or replace function public.sap_receipts_sync(p_company text, p_warehouse text, p_lines jsonb)
returns integer
language plpgsql
set search_path to 'public'
as $function$
declare
  v_count integer;
begin
  -- เปลี่ยนบริษัทหรือคลังที่เชื่อมต่อแล้ว: ทิ้งรายการของเดิมที่ยังไม่มีใครทำอะไร
  delete from sap_receipt_lines
   where status = 'pending' and (company <> p_company or warehouse <> p_warehouse);

  insert into sap_receipt_lines as t (company, doc_entry, line_num, doc_num, doc_date, vendor_name, vendor_ref,
                                      warehouse, item_code, item_name, sap_unit, sap_quantity, returned_quantity, canceled)
  select p_company, x.doc_entry, x.line_num, x.doc_num, x.doc_date, x.vendor_name, x.vendor_ref,
         p_warehouse, x.item_code, x.item_name, x.sap_unit, x.sap_quantity, x.returned_quantity, x.canceled
    from jsonb_to_recordset(p_lines) as x(doc_entry integer, line_num integer, doc_num integer, doc_date date,
         vendor_name text, vendor_ref text, item_code text, item_name text, sap_unit text,
         sap_quantity numeric, returned_quantity numeric, canceled boolean)
  on conflict (company, doc_entry, line_num) do update
     set vendor_name = excluded.vendor_name, vendor_ref = excluded.vendor_ref, item_name = excluded.item_name,
         sap_unit = excluded.sap_unit, sap_quantity = excluded.sap_quantity,
         returned_quantity = excluded.returned_quantity, canceled = excluded.canceled, updated_at = now()
   where (t.vendor_name, t.vendor_ref, t.item_name, t.sap_unit, t.sap_quantity, t.returned_quantity, t.canceled)
         is distinct from
         (excluded.vendor_name, excluded.vendor_ref, excluded.item_name, excluded.sap_unit, excluded.sap_quantity,
          excluded.returned_quantity, excluded.canceled);
  get diagnostics v_count = row_count;
  return v_count;
end;
$function$;

-- บวกสต๊อกตามใบรับ (หรือปรับตามใบที่ SAP ยกเลิก/คืนภายหลัง)
-- ล็อกแถวก่อนตรวจเสมอ กดยืนยันพร้อมกันหลายคนหรือกดซ้ำจึงไม่บวกซ้ำ  ทุกบรรทัดอยู่ใน transaction เดียว
-- p_lines: [{id, item_id, factor, net}]  net = จำนวนสุทธิที่ผู้ยืนยันเห็น ถ้า SAP เปลี่ยนไปแล้วจะไม่บวก
create or replace function public.sap_receipts_post(p_lines jsonb, p_user text, p_source text)
returns table(line_id bigint, result text, change integer)
language plpgsql
set search_path to 'public'
as $function$
declare
  x       record;
  r       sap_receipt_lines%rowtype;
  v_inv   inventory%rowtype;
  v_goal  numeric;
  v_delta integer;
  v_head  text := 'GRS-' || to_char(now() at time zone 'Asia/Bangkok', 'YYMMDD');
  v_run   integer;
begin
  perform pg_advisory_xact_lock(hashtext('sap_receipts_post'));
  select coalesce(max(substr(transaction_id, length(v_head) + 1)::integer), 0) into v_run
    from transaction_logs where transaction_id like v_head || '%';

  for x in select * from jsonb_to_recordset(p_lines) as j(id bigint, item_id bigint, factor numeric, net numeric) order by j.id loop
    line_id := x.id;
    change := 0;
    select * into r from sap_receipt_lines where id = x.id for update;
    if not found or not r.is_open or r.net_quantity <> x.net then
      result := 'changed'; return next; continue;
    end if;
    -- ปรับใบที่รับไปแล้ว ต้องใช้พัสดุและตัวคูณเดิมเสมอ
    if r.status = 'received' then
      x.item_id := r.item_id;
      x.factor := r.unit_factor;
    end if;
    v_goal := r.net_quantity * x.factor;
    if x.factor is null or x.factor <= 0 or abs(v_goal - round(v_goal)) > 0.0001 then
      result := 'fraction'; return next; continue;
    end if;
    v_delta := round(v_goal)::integer - r.received_quantity;

    update inventory set quantity = quantity + v_delta, updated_at = now()
     where id = x.item_id and (v_delta >= 0 or quantity + v_delta >= 0)
     returning * into v_inv;
    if not found then
      result := 'insufficient'; return next; continue;
    end if;

    if v_delta <> 0 then
      v_run := v_run + 1;
      insert into transaction_logs (transaction_id, type, reference_no, item_id, item_code, item_name, quantity_change,
                                    unit, unit_price, value_change, new_stock_quantity, received_by, notes, source)
      values (v_head || lpad(v_run::text, greatest(4, length(v_run::text)), '0'),
              case when v_delta > 0 then 'Goods Receipt' else 'Goods Receipt Reversal' end,
              'GRPO-' || r.doc_num, v_inv.id, v_inv.code, v_inv.name, v_delta,
              v_inv.unit, v_inv.unit_price, v_delta * v_inv.unit_price, v_inv.quantity, p_user,
              concat_ws(' · ',
                case when r.status = 'received' then 'ปรับตาม SAP (ยกเลิก/คืน/แก้ไข)' else 'ใบรับสินค้า SAP' end || ' วันที่ ' || to_char(r.doc_date, 'DD/MM/YYYY'),
                nullif(r.vendor_name, ''),
                case when r.vendor_ref <> '' then 'ใบส่งของ ' || r.vendor_ref end),
              p_source);
    end if;
    update sap_receipt_lines
       set status = 'received', posted_net = r.net_quantity, received_quantity = round(v_goal)::integer,
           unit_factor = x.factor, item_id = x.item_id, handled_by = p_user, handled_at = now(), updated_at = now()
     where id = r.id;
    result := 'ok'; change := v_delta;
    return next;
  end loop;
end;
$function$;

revoke execute on function public.sap_receipts_sync(text, text, jsonb) from public, anon, authenticated;
revoke execute on function public.sap_receipts_post(jsonb, text, text) from public, anon, authenticated;
grant  execute on function public.sap_receipts_sync(text, text, jsonb) to service_role;
grant  execute on function public.sap_receipts_post(jsonb, text, text) to service_role;

-- ── ส่งใบเบิกเข้า SAP (เหมือน docs/supabase-sap-issues.sql) ──────────────────
-- 1 แถว = 1 Goods Issue ใน SAP  ใบเบิก 1 ใบแยกตามหมวดวัสดุ เพราะ Goods Issue Type อยู่ที่หัวเอกสาร
-- ของค้างจ่ายที่จ่ายเพิ่มหลังส่งไปแล้ว เป็นแถวใหม่ต่อท้าย (seq = 2, 3, …)
create table if not exists public.sap_issue_docs (
  id              bigint generated always as identity primary key,
  requisition_id  text not null,
  seq             integer not null,
  ref             text not null unique,                 -- เลขใบเบิก[/seq] อยู่ต้นช่อง Remarks ใน SAP ใช้ตรวจว่าเคยสร้างแล้วหรือยัง
  category        text not null,                        -- หมวดวัสดุ
  company         text not null,                        -- ฐานข้อมูลบริษัท SAP ปลายทาง
  doc_date        date not null,
  payload         jsonb not null,                       -- เนื้อหาเอกสารที่โปรแกรมตัวกลางใช้สร้าง Goods Issue
  -- queued = รอตัวกลางมารับ  sending = ตัวกลางรับไปแล้ว ยังไม่รู้ผล  failed = SAP ไม่รับ ไม่มีเอกสารเกิดขึ้น
  status          text not null default 'queued' check (status in ('queued', 'sending', 'posted', 'failed')),
  error           text not null default '',
  sap_doc_entry   integer,
  sap_doc_num     integer,
  requested_by    text not null,
  requested_at    timestamptz not null default now(),
  claimed_at      timestamptz,
  finished_at     timestamptz,
  unique (requisition_id, seq)
);
create index if not exists idx_sap_issue_docs_status on public.sap_issue_docs (status, id);

-- รายการจ่ายที่ไม่ต้องส่งอีก: อยู่ในเอกสารข้างบน หรือ (doc_id ว่าง) เจ้าหน้าที่บันทึกใน SAP เองแล้ว
-- transaction_id เป็น primary key รายการจ่ายหนึ่งจึงอยู่ได้เอกสารเดียวเสมอ
create table if not exists public.sap_issue_txns (
  transaction_id  text primary key references public.transaction_logs(transaction_id),
  doc_id          bigint references public.sap_issue_docs(id) on delete cascade,
  marked_by       text not null,
  marked_at       timestamptz not null default now()
);
create index if not exists idx_sap_issue_txns_doc on public.sap_issue_txns (doc_id);

alter table public.sap_issue_docs enable row level security;
alter table public.sap_issue_txns enable row level security;
grant select, insert, update, delete on public.sap_issue_docs, public.sap_issue_txns to service_role;

-- รายการจ่ายตามใบเบิกตั้งแต่ p_since ที่ยังไม่ได้ส่งและยังไม่ได้บันทึกเอง
create or replace function public.sap_issue_pending(p_since timestamptz)
returns table(transaction_id text, issued_at timestamptz, requisition_id text, item_id bigint, item_code text, item_name text,
              category text, unit text, quantity integer, unit_price numeric, department text, requestor_name text)
language sql stable
set search_path to 'public'
as $function$
  select l.transaction_id, l."timestamp", l.reference_no, l.item_id, coalesce(i.code, l.item_code), coalesce(i.name, l.item_name),
         coalesce(i.category, ''), coalesce(i.unit, l.unit, ''), -l.quantity_change, coalesce(i.unit_price, l.unit_price, 0),
         coalesce(r.requestor_department, ''), coalesce(r.requestor_name, '')
    from transaction_logs l
    left join inventory i on i.id = l.item_id
    left join requisitions r on r.id = l.reference_no
   where l.type = 'Requisition Issue' and l.quantity_change < 0 and l.reference_no is not null and l."timestamp" >= p_since
     and not exists (select 1 from sap_issue_txns t where t.transaction_id = l.transaction_id);
$function$;

-- ตั้งคิวส่ง  p_docs: [{requisition_id, category, doc_date, payload, txns: [transaction_id, …]}]
-- ทำทีละเอกสาร ถ้ารายการจ่ายใดในนั้นถูกส่งหรือบันทึกเองไปแล้ว จะข้ามทั้งเอกสาร กดส่งพร้อมกันหลายคนจึงไม่ซ้ำ
create or replace function public.sap_issue_queue(p_docs jsonb, p_company text, p_user text)
returns table(requisition text, queued boolean)
language plpgsql
set search_path to 'public'
as $function$
declare
  x      record;
  v_seq  integer;
  v_doc  bigint;
begin
  perform pg_advisory_xact_lock(hashtext('sap_issues'));
  for x in select * from jsonb_to_recordset(p_docs) as j(requisition_id text, category text, doc_date date, payload jsonb, txns jsonb) loop
    requisition := x.requisition_id;
    queued := jsonb_array_length(x.txns) > 0
      and not exists (select 1 from sap_issue_txns t where t.transaction_id in (select jsonb_array_elements_text(x.txns)));
    if queued then
      select coalesce(max(seq), 0) + 1 into v_seq from sap_issue_docs d where d.requisition_id = x.requisition_id;
      insert into sap_issue_docs (requisition_id, category, seq, ref, company, doc_date, payload, requested_by)
      values (x.requisition_id, x.category, v_seq, x.requisition_id || case when v_seq > 1 then '/' || v_seq else '' end,
              p_company, x.doc_date, x.payload, p_user)
      returning id into v_doc;
      insert into sap_issue_txns (transaction_id, doc_id, marked_by)
      select t, v_doc, p_user from jsonb_array_elements_text(x.txns) t;
    end if;
    return next;
  end loop;
end;
$function$;

-- เจ้าหน้าที่บันทึกใน SAP เองแล้ว (เช่น ด้วยไฟล์ Good Issue)  คืนจำนวนที่เอาออกจากรายการรอส่งจริง
create or replace function public.sap_issue_mark(p_txns jsonb, p_user text)
returns integer
language plpgsql
set search_path to 'public'
as $function$
declare
  v_count integer;
begin
  perform pg_advisory_xact_lock(hashtext('sap_issues'));
  insert into sap_issue_txns (transaction_id, marked_by)
  select l.transaction_id, p_user from transaction_logs l
   where l.type = 'Requisition Issue' and l.transaction_id in (select jsonb_array_elements_text(p_txns))
  on conflict (transaction_id) do nothing;
  get diagnostics v_count = row_count;
  return v_count;
end;
$function$;

-- ตัวกลางมารับงานทีละใบ  ใบที่รับไปเกิน p_retry_minutes แล้วไม่แจ้งผล (เครื่องดับ เน็ตหลุด) จะให้รับใหม่
-- ตัวกลางค้นเลขอ้างอิงใน SAP ก่อนสร้างทุกครั้ง ใบที่สร้างไปแล้วจึงไม่ถูกสร้างซ้ำ
create or replace function public.sap_issue_claim(p_company text, p_retry_minutes integer)
returns setof public.sap_issue_docs
language sql
set search_path to 'public'
as $function$
  update sap_issue_docs set status = 'sending', claimed_at = now()
   where id = (select id from sap_issue_docs
                where company = p_company
                  and (status = 'queued' or (status = 'sending' and claimed_at < now() - make_interval(mins => p_retry_minutes)))
                order by id limit 1 for update skip locked)
  returning *;
$function$;

revoke execute on function public.sap_issue_pending(timestamptz) from public, anon, authenticated;
revoke execute on function public.sap_issue_queue(jsonb, text, text) from public, anon, authenticated;
revoke execute on function public.sap_issue_mark(jsonb, text) from public, anon, authenticated;
revoke execute on function public.sap_issue_claim(text, integer) from public, anon, authenticated;
grant  execute on function public.sap_issue_pending(timestamptz) to service_role;
grant  execute on function public.sap_issue_queue(jsonb, text, text) to service_role;
grant  execute on function public.sap_issue_mark(jsonb, text) to service_role;
grant  execute on function public.sap_issue_claim(text, integer) to service_role;

-- ── ใบเสนอความต้องการซื้อ (เหมือน docs/supabase-purchase-requests.sql) ───────
create table if not exists public.purchase_requests (
  id               text primary key,                    -- เลขที่ เช่น PR-2026-00001 (รูปแบบตั้งได้ในเมนูตั้งค่าระบบ)
  doc_date         date not null,
  kind             text not null default 'buy' check (kind in ('buy', 'hire', 'rent')),
  department       text not null default '',
  phone            text not null default '',
  budget_ref       text not null default '',            -- อ้างอิงงบ (ถ้ามี)
  note             text not null default '',            -- เหตุผลที่ต้องการซื้อ
  vat_mode         text not null default 'add' check (vat_mode in ('add', 'included', 'none')),
  items            jsonb not null,                      -- [{itemId, code, name, unit, monthlyUsage, quantity, unitPrice, amount}]
  committee        jsonb not null default '[]'::jsonb,  -- ชื่อกรรมการตรวจรับ เรียงตามลำดับ
  subtotal         numeric(14,2) not null default 0,
  vat              numeric(14,2) not null default 0,
  total            numeric(14,2) not null default 0,
  status           text not null default 'active' check (status in ('active', 'cancelled')),
  cancel_reason    text not null default '',
  created_by       text not null,
  created_by_name  text not null default '',
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now()
);
create index if not exists idx_purchase_requests_created on public.purchase_requests (created_at desc);

-- ส่งร่างเข้า SAP เป็น Purchase Request
alter table public.purchase_requests
  add column if not exists sap_status       text check (sap_status in ('queued', 'sending', 'posted', 'failed')),  -- ว่าง = ร่าง ยังไม่ส่ง
  add column if not exists sap_company      text not null default '',   -- Database Name ของบริษัทใน SAP ที่ส่งเข้า
  add column if not exists sap_payload      jsonb,                      -- เนื้อหาที่ให้โปรแกรมตัวกลางสร้างใน SAP
  add column if not exists sap_error        text not null default '',
  add column if not exists sap_doc_entry    integer,
  add column if not exists sap_doc_num      integer,                    -- เลขที่ Purchase Request ใน SAP
  add column if not exists sap_requested_by text not null default '',
  add column if not exists sap_requested_at timestamptz,
  add column if not exists sap_claimed_at   timestamptz,
  add column if not exists sap_finished_at  timestamptz;
create index if not exists idx_purchase_requests_sap on public.purchase_requests (sap_requested_at) where sap_status in ('queued', 'sending');

alter table public.purchase_requests enable row level security;
grant select, insert, update, delete on public.purchase_requests to service_role;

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
                     'chat_conversations','chat_members','chat_messages','sap_receipt_lines','sap_issue_docs','sap_issue_txns','purchase_requests');
