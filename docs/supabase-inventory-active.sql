-- เพิ่มสถานะใช้งาน / Inactive ให้พัสดุแต่ละรายการ
-- รันใน Supabase Dashboard -> SQL Editor ครั้งเดียว "ทั้งฐาน Demo และฐาน Production" (รันซ้ำได้ ไม่กระทบข้อมูลเดิม)
alter table public.inventory
  add column if not exists is_active boolean not null default true;

comment on column public.inventory.is_active is 'false = Inactive: เบิกใหม่ไม่ได้ และไม่นับในรายการต้องสั่งซื้อ แต่ยอดและประวัติยังอยู่';

-- ให้ Data API เห็นคอลัมน์ใหม่ทันที
notify pgrst, 'reload schema';
