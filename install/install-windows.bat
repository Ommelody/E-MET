@echo off
chcp 65001 >nul
cd /d "%~dp0\.."
where node >nul 2>nul || (echo ไม่พบ Node.js - ดาวน์โหลดและติดตั้งจาก https://nodejs.org ก่อน แล้วรันไฟล์นี้อีกครั้ง & pause & exit /b 1)
node install\deploy.mjs
pause
