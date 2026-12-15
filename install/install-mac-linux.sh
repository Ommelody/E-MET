#!/usr/bin/env bash
cd "$(dirname "$0")/.." || exit 1
command -v node >/dev/null || { echo "ไม่พบ Node.js — ติดตั้งจาก https://nodejs.org ก่อน แล้วรันอีกครั้ง"; exit 1; }
node install/deploy.mjs
