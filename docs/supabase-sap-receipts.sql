-- ============================================================================
-- THAMC e-Material — ดึงใบรับสินค้าจาก SAP เข้าคลัง
-- วิธีใช้: Supabase Dashboard → SQL Editor → New query → วางไฟล์นี้ทั้งไฟล์ → Run
--         ต้องรันทั้งฐาน Demo และฐาน Production
-- รันซ้ำได้ ไม่ลบและไม่แก้ข้อมูลเดิม
-- ============================================================================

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

-- ให้ Data API เห็นตารางใหม่ทันที
notify pgrst, 'reload schema';

select 'พร้อมใช้: ใบรับสินค้าจาก SAP' as result;
