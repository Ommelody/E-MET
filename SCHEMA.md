{
  "compilerOptions": {
    "target": "ES2022",
    "module": "ESNext",
    "lib": ["ES2022", "DOM", "DOM.Iterable"],
    "moduleResolution": "bundler",
    "jsx": "react-jsx",
    "strict": true,
    "skipLibCheck": true,
    "esModuleInterop": true,
    "isolatedModules": true,
    "moduleDetection": "force",
    "noEmit": true,
    "types": ["node"]
  },
  "include": ["src", "server"]
}

## users.status (2026-12-09)
`alter table users add column status text not null default 'active' check (status in ('active','pending','inactive'));`
- `pending` = สมัครเองแล้ว รอ Admin อนุมัติ (เข้าสู่ระบบไม่ได้)
- `inactive` = Admin ปิดการใช้งาน (เข้าสู่ระบบไม่ได้ และถูกออกจากระบบภายใน ~30 วินาที)
