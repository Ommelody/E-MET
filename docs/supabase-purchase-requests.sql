-- ใบเสนอความต้องการซื้อ / จ้าง / เช่า (ทำจากหน้า "จุดสั่งซื้ออัตโนมัติ")
-- รันใน Supabase Dashboard -> SQL Editor "ทั้งฐาน Demo และฐาน Production" (รันซ้ำได้ ไม่กระทบข้อมูลเดิม)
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

-- ส่งร่างเข้า SAP เป็น Purchase Request (เพิ่มภายหลัง ฐานที่มีตารางอยู่แล้วให้รันไฟล์นี้ซ้ำ)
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

-- ให้ Data API เห็นตารางและคอลัมน์ใหม่ทันที
notify pgrst, 'reload schema';
