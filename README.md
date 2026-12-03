# THAMC e-Material v2 (rewrite)

เขียนใหม่ทั้งระบบ — React + Vite (frontend) + Cloudflare Workers + `@supabase/supabase-js` (backend)
ใช้ **ฐานข้อมูล Supabase เดิม** โดย service key อยู่ฝั่งเซิร์ฟเวอร์ (อ่านจาก env ของ Cloudflare)

Deploy บน **Cloudflare Workers (Static Assets)**: หน้าเว็บ (`dist/`) เสิร์ฟเป็น static, ส่วน `/api/*` ทำงานใน Worker
(`worker/index.ts`) — frontend และ API อยู่โดเมนเดียวกันเหมือนเดิม

## โครงสร้าง
```
├─ wrangler.toml            # ตั้งค่า Cloudflare Worker "e-met" (assets = dist, nodejs_compat)
├─ .dev.vars.example        # ก๊อปเป็น .dev.vars แล้วกรอกค่า Supabase (ใช้ตอนรันในเครื่อง)
├─ worker/index.ts          # Worker: /api/* → server/app.ts, ที่เหลือเสิร์ฟหน้าเว็บจาก dist/
├─ server/                  # backend
│  ├─ app.ts                # รวม router ทุกโมดูลใต้ /api
│  ├─ config.ts             # อ่าน env จาก Cloudflare
│  ├─ supabase.ts           # admin client (service_role, ข้าม RLS)
│  ├─ lib/router.ts         # router ขนาดเล็ก API แบบ Express (req/res) บน Web Request/Response
│  ├─ lib/background.ts     # งานเบื้องหลัง (audit log) ผ่าน ctx.waitUntil
│  └─ modules/*.ts          # auth, inventory, requisitions, reports, ...
└─ src/                     # frontend (React) — เรียก API แบบ same-origin (/api)
```

## รันในเครื่อง
```bash
cp .dev.vars.example .dev.vars   # แล้วกรอก SUPABASE_URL + SUPABASE_SERVICE_KEY
npm install
npm run dev                      # build แล้วรัน wrangler dev → http://localhost:8788
```
ถ้าต้องการแก้หน้าเว็บแบบ hot reload: เปิด `npm run dev` ไว้ แล้วเปิดอีกหน้าต่างรัน `npm run dev:ui`
(Vite ที่ http://localhost:5173 จะ proxy `/api` ไปที่พอร์ต 8788)

## Deploy บน Cloudflare Workers

### วิธีที่ 1: เชื่อม GitHub (แนะนำ — push เข้า main แล้ว deploy อัตโนมัติ)
1. Cloudflare Dashboard → **Workers & Pages** → **Create** → **Import a repository** → เลือก `Ommelody/E-MET`
2. Build configuration
   - Build command: `npm run build`
   - Deploy command: `npx wrangler deploy`
   - Root directory: `/`
   - ชื่อ Worker ต้องตรงกับ `name` ใน `wrangler.toml` (ตอนนี้คือ `e-met`)
3. เข้า Worker → **Settings → Variables and secrets** → **+ Add** แบบ **Secret**
   | ชื่อ | ค่า |
   |---|---|
   | `SUPABASE_URL` | URL ของโปรเจกต์ Supabase |
   | `SUPABASE_SERVICE_KEY` | service_role key ของ Supabase |
4. ไปที่ **Deployments** แล้วสั่ง build ใหม่ (หรือ push เข้า `main`)
5. ตรวจ: เปิด `https://e-met.<subdomain>.workers.dev/api/health` ต้องได้ `{"ok":true}`
6. (ถ้ามี) **Domains** → เพิ่มโดเมนของหน่วยงาน

### วิธีที่ 2: deploy จากเครื่องด้วย Wrangler
```bash
npx wrangler login
npx wrangler secret put SUPABASE_URL
npx wrangler secret put SUPABASE_SERVICE_KEY
npm run deploy
```

> 🔐 **รหัสผ่าน:** เก็บเป็น PBKDF2-SHA256 (WebCrypto, ~3 ms CPU) จึงใช้แผน **Workers Free** (ลิมิต 10 ms CPU/request) ได้
> บัญชีเก่าที่เป็น `hashed_...` ล็อกอินได้ตามปกติและถูกอัปเกรดเป็น PBKDF2 อัตโนมัติ
> บัญชีที่เป็น bcrypt (`$2a$...`) ยังตรวจได้ แต่ใช้ CPU ~80 ms+ อาจเกินลิมิตแผนฟรี → ถ้าล็อกอินไม่ได้ให้ Admin รีเซ็ตรหัสผ่านให้ในหน้า Admin
> (ดูจำนวนบัญชี bcrypt ได้ด้วย SQL: `select count(*) from users where password like '$2%';`)

> ℹ️ ขนาด request สูงสุด 100 MB (แผน Free/Pro) — พอสำหรับการอัปโหลดรูปพัสดุแบบ base64

## สถานะการพัฒนา
- [x] Backend foundation (config, supabase client, Cloudflare Workers)
- [x] โมดูล Auth (login / register / profile / departments)
- [x] Frontend scaffold + หน้าล็อกอิน (ต่อ API จริง)
- [x] โมดูล Inventory (คลังพัสดุ + CRUD + รูป + ตัดสต๊อก)
- [x] โมดูล Requisitions + การอนุมัติ (หัวหน้างาน → พัสดุ → จ่ายของ/ค้างจ่าย)
- [x] Goods Receipt (รับวัสดุเข้าคลัง)
- [x] Dashboard, Reports (7 รายงาน + CSV), Admin, Profile
- [x] ระบบเอกสาร (ใบเบิก/ใบจ่าย) ผ่าน signed URL (bucket pdfs เป็น private)

> ⚠️ เอกสารสร้างเป็น HTML (เปิดในเบราว์เชอร์แล้วสั่ง Print → Save as PDF ได้) เหมือนระบบเดิม
