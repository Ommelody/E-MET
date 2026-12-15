# THAMC e-Material v2 (rewrite)

เขียนใหม่ทั้งระบบ — React + Vite (frontend) + Cloudflare Pages Functions + `@supabase/supabase-js` (backend)
ใช้ **ฐานข้อมูล Supabase เดิม** โดย service key อยู่ฝั่งเซิร์ฟเวอร์ (อ่านจาก env ของ Cloudflare)

Deploy บน **Cloudflare Pages**: หน้าเว็บ (`dist/`) เสิร์ฟเป็น static, ส่วน `/api/*` ทำงานบน Pages Functions
(`functions/api/[[path]].ts`) — frontend และ API อยู่โดเมนเดียวกันเหมือนเดิม

## โครงสร้าง
```
├─ wrangler.toml            # ตั้งค่า Cloudflare Pages (output dir, nodejs_compat)
├─ .dev.vars.example        # ก๊อปเป็น .dev.vars แล้วกรอกค่า Supabase (ใช้ตอนรันในเครื่อง)
├─ functions/api/[[path]].ts# Pages Function: รับทุก /api/* แล้วส่งต่อให้ server/app.ts
├─ server/                  # backend
│  ├─ app.ts                # รวม router ทุกโมดูลใต้ /api
│  ├─ config.ts             # อ่าน env จาก Cloudflare
│  ├─ supabase.ts           # admin client (service_role, ข้าม RLS)
│  ├─ lib/router.ts         # router ขนาดเล็ก API แบบ Express (req/res) บน Web Request/Response
│  ├─ lib/background.ts     # งานเบื้องหลัง (audit log) ผ่าน ctx.waitUntil
│  └─ modules/*.ts          # auth, inventory, requisitions, reports, ...
└─ src/                     # frontend (React) — เรียก API แบบ same-origin (/api)
```

## ติดตั้งที่หน่วยงานอื่น (แพ็คติดตั้งสำเร็จรูป)
ดู [`install/คู่มือการติดตั้ง.md`](install/คู่มือการติดตั้ง.md) — มีไฟล์ SQL สร้างฐานข้อมูลใหม่ทั้งหมด (`install/database/`),
ตัวช่วย deploy อัตโนมัติ (`install/install-windows.bat`) และแม่แบบนำเข้าข้อมูล (`install/templates/`)
สร้างไฟล์ zip สำหรับส่งต่อ: `bash scripts/make-install-package.sh <โฟลเดอร์ปลายทาง> [คู่มือการติดตั้ง.pdf] [คู่มือการใช้งาน.pdf]`

## รันในเครื่อง
```bash
cp .dev.vars.example .dev.vars   # แล้วกรอก SUPABASE_URL + SUPABASE_SERVICE_KEY
npm install
npm run dev                      # build แล้วรัน wrangler pages dev → http://localhost:8788
```
ถ้าต้องการแก้หน้าเว็บแบบ hot reload: เปิด `npm run dev` ไว้ แล้วเปิดอีกหน้าต่างรัน `npm run dev:ui`
(Vite ที่ http://localhost:5173 จะ proxy `/api` ไปที่พอร์ต 8788)

## Deploy บน Cloudflare Pages

### วิธีที่ 1: เชื่อม GitHub (แนะนำ — push แล้ว deploy อัตโนมัติ)
1. Cloudflare Dashboard → **Workers & Pages** → **Create application** → แท็บ **Pages** → **Import an existing Git repository** → เลือก repo นี้
   - Project name: `e-met` (ต้องตรงกับ `name` ใน `wrangler.toml`)
   - Production branch: `main`
2. Build settings
   - Framework preset: `None` (หรือ `Vite`)
   - Build command: `npm run build`
   - Build output directory: `dist`
3. **Settings → Variables and Secrets** (ตั้งทั้ง Production และ Preview) แบบ *Secret*
   | ชื่อ | ค่า |
   |---|---|
   | `SUPABASE_URL` | URL ของโปรเจกต์ Supabase |
   | `SUPABASE_SERVICE_KEY` | service_role key ของ Supabase |
4. กด **Save and Deploy** — `wrangler.toml` ในรีโปจะตั้ง `nodejs_compat` และ compatibility date ให้เอง
5. (ถ้ามี) **Custom domains** → เพิ่มโดเมนของหน่วยงาน

### วิธีที่ 2: deploy จากเครื่องด้วย Wrangler
```bash
npx wrangler login
npx wrangler pages project create e-met   # ครั้งแรกเท่านั้น (ชื่อต้องตรงกับ name ใน wrangler.toml)
npx wrangler pages secret put SUPABASE_URL
npx wrangler pages secret put SUPABASE_SERVICE_KEY
npm run deploy
```

> 🔐 **รหัสผ่าน:** เก็บเป็น PBKDF2-SHA256 (WebCrypto, ~3 ms CPU) จึงใช้แผน **Workers Free** (ลิมิต 10 ms CPU/request) ได้
> บัญชีเก่าที่เป็น `hashed_...` ล็อกอินได้ตามปกติและถูกอัปเกรดเป็น PBKDF2 อัตโนมัติ
> บัญชีที่เป็น bcrypt (`$2a$...`) ยังตรวจได้ แต่ใช้ CPU ~80 ms+ อาจเกินลิมิตแผนฟรี → ถ้าล็อกอินไม่ได้ให้ Admin รีเซ็ตรหัสผ่านให้ในหน้า Admin
> (ดูจำนวนบัญชี bcrypt ได้ด้วย SQL: `select count(*) from users where password like '$2%';`)

> ℹ️ ขนาด request สูงสุด 100 MB (แผน Free/Pro) — พอสำหรับการอัปโหลดรูปพัสดุแบบ base64

## สถานะการพัฒนา
- [x] Backend foundation (config, supabase client, Cloudflare Pages Functions)
- [x] โมดูล Auth (login / register / profile / departments)
- [x] Frontend scaffold + หน้าล็อกอิน (ต่อ API จริง)
- [x] โมดูล Inventory (คลังพัสดุ + CRUD + รูป + ตัดสต๊อก)
- [x] โมดูล Requisitions + การอนุมัติ (หัวหน้างาน → พัสดุ → จ่ายของ/ค้างจ่าย)
- [x] Goods Receipt (รับวัสดุเข้าคลัง)
- [x] Dashboard, Reports (7 รายงาน + CSV), Admin, Profile
- [x] ระบบเอกสาร (ใบเบิก/ใบจ่าย) ผ่าน signed URL (bucket pdfs เป็น private)

> ⚠️ เอกสารสร้างเป็น HTML (เปิดในเบราว์เชอร์แล้วสั่ง Print → Save as PDF ได้) เหมือนระบบเดิม
