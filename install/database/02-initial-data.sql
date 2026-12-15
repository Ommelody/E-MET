-- ============================================================================
-- THAMC e-Material — ข้อมูลเริ่มต้น (รันหลัง 01-schema.sql)
-- ----------------------------------------------------------------------------
-- สร้าง: หน่วยงานเริ่มต้น 1 หน่วยงาน + บัญชีผู้ดูแลระบบ (Admin) 1 บัญชี
--
--   ชื่อผู้ใช้:  admin
--   รหัสผ่าน:   Admin@1234      ← เข้าสู่ระบบครั้งแรกแล้ว "เปลี่ยนทันที" ที่เมนูโปรไฟล์
--
-- แก้ชื่อหน่วยงานด้านล่างได้ก่อนรัน (ต้องแก้ทั้ง 2 จุดให้ตรงกัน)
-- หน่วยงานอื่น ๆ และผู้ใช้คนอื่นเพิ่มภายหลังได้ในเมนู "ผู้ดูแลระบบ"
-- ============================================================================

insert into public.departments (name) values ('งานพัสดุ')
on conflict (name) do nothing;

insert into public.users (username, password, name, department, role, status)
values (
  'admin',
  'pbkdf2_sha256$20000$mOHQA+dktTVYf7ziYV3Irw==$Mt0SYxVIdumMoSNgjEE3JAwfE2D9kXqoQNcu6Uchres=',
  'ผู้ดูแลระบบ',
  'งานพัสดุ',
  'Admin',
  'active'
)
on conflict (username) do nothing;

select 'สร้างบัญชี admin เรียบร้อย — เข้าสู่ระบบด้วย admin / Admin@1234 แล้วเปลี่ยนรหัสผ่านทันที' as result
where exists (select 1 from public.users where username = 'admin');
