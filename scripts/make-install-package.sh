#!/usr/bin/env bash
# สร้างแพ็คติดตั้งสำเร็จรูป (zip) สำหรับนำระบบไปติดตั้งที่หน่วยงานอื่น
# ใช้:  bash scripts/make-install-package.sh <โฟลเดอร์ปลายทาง> [คู่มือการติดตั้ง.pdf] [คู่มือการใช้งาน.pdf]
# ไฟล์ app/ มาจาก commit ปัจจุบัน (HEAD) — commit งานให้เรียบร้อยก่อนรัน
set -euo pipefail
cd "$(dirname "$0")/.."
OUT="${1:?ระบุโฟลเดอร์ปลายทาง}"; INSTALL_PDF="${2:-}"; USER_PDF="${3:-}"
VERSION="$(date +%Y%m%d)-$(git rev-parse --short HEAD)"
NAME="E-Material-ติดตั้ง"
STAGE="$(mktemp -d)/$NAME"
mkdir -p "$STAGE/app" "$STAGE/1-ฐานข้อมูล" "$STAGE/2-แม่แบบนำเข้าข้อมูล" "$OUT"

# ซอร์สโค้ดที่จำเป็นต่อการ build/deploy เท่านั้น (ไม่รวมไฟล์เก่าที่ค้างอยู่ใน root ของ repo)
APP_PATHS=(index.html package.json package-lock.json tsconfig.json vite.config.ts wrangler.toml
  .node-version .gitignore .dev.vars.example README.md SCHEMA.md
  functions server src public scripts/backup.mjs install/deploy.mjs install/install-windows.bat
  install/install-mac-linux.sh install/tools)
git archive HEAD "${APP_PATHS[@]}" | tar -x -C "$STAGE/app"
# ชื่อโปรเจกต์ใน wrangler.toml เป็นของระบบเดิม — ตัวช่วยติดตั้งใช้ --project-name จึงตั้งเป็นชื่อกลาง
sed -i.bak 's/^name = "e-met"/name = "e-material"/' "$STAGE/app/wrangler.toml" && rm -f "$STAGE/app/wrangler.toml.bak"

cp install/database/*.sql "$STAGE/1-ฐานข้อมูล/"
cp install/templates/* "$STAGE/2-แม่แบบนำเข้าข้อมูล/"
cp "install/คู่มือการติดตั้ง.md" "$STAGE/"
[ -n "$INSTALL_PDF" ] && cp "$INSTALL_PDF" "$STAGE/คู่มือการติดตั้ง.pdf"
[ -n "$USER_PDF" ] && cp "$USER_PDF" "$STAGE/คู่มือการใช้งาน.pdf"
cat > "$STAGE/อ่านก่อน.txt" <<TXT
THAMC e-Material — แพ็คติดตั้งระบบ (เวอร์ชัน $VERSION)

เริ่มที่ไฟล์ "คู่มือการติดตั้ง.pdf" (หรือ .md) ขั้นตอนโดยย่อ:
  1. สร้างโปรเจกต์ Supabase แล้วรัน 1-ฐานข้อมูล/01-schema.sql และ 02-initial-data.sql ใน SQL Editor
  2. ดับเบิลคลิก app/install/install-windows.bat (ต้องมี Node.js 20+) แล้วกรอก Supabase URL + Secret key
  3. เข้าสู่ระบบ admin / Admin@1234 แล้วเปลี่ยนรหัสผ่านทันที
TXT

ZIP="$(cd "$OUT" && pwd)/$NAME-$VERSION.zip"
rm -f "$ZIP"
# ใช้ Python zipfile เพื่อให้ชื่อไฟล์ภาษาไทยมี UTF-8 flag (Windows แตกไฟล์แล้วชื่อไม่เพี้ยน)
python3 - "$(dirname "$STAGE")" "$NAME" "$ZIP" <<'PY'
import os, sys, zipfile
root, name, out = sys.argv[1:4]
with zipfile.ZipFile(out, "w", zipfile.ZIP_DEFLATED, compresslevel=9) as z:
    for d, _, files in os.walk(os.path.join(root, name)):
        for f in sorted(files):
            full = os.path.join(d, f)
            info = zipfile.ZipInfo.from_file(full, os.path.relpath(full, root))
            if f.endswith((".sh", ".mjs")): info.external_attr = (0o100755 << 16)
            with open(full, "rb") as fh: z.writestr(info, fh.read(), zipfile.ZIP_DEFLATED)
PY
echo "$ZIP"
