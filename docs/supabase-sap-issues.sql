-- ============================================================================
-- THAMC e-Material — ส่งใบเบิกเข้า SAP เป็น Goods Issue รายใบ
-- วิธีใช้: Supabase Dashboard → SQL Editor → New query → วางไฟล์นี้ทั้งไฟล์ → Run
--         ต้องรันทั้งฐาน Demo และฐาน Production
-- รันซ้ำได้ ไม่ลบและไม่แก้ข้อมูลเดิม  รันแล้วยังไม่มีอะไรถูกส่งเข้า SAP
-- ============================================================================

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

-- ให้ Data API เห็นตารางใหม่ทันที
notify pgrst, 'reload schema';

select 'พร้อมใช้: ส่งใบเบิกเข้า SAP' as result;
