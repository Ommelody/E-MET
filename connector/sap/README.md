# โปรแกรมตัวกลาง SAP → THAMC e-Material

อ่านยอดคงเหลือจาก SAP Business One ผ่าน DI API แล้วส่งเข้าหน้า **เทียบยอด SAP** ใน E-MET

- อ่านอย่างเดียว ไม่สร้างหรือแก้เอกสารใน SAP และไม่เปลี่ยนยอดคงเหลือใน E-MET
- โปรแกรมติดต่อออกไปหา E-MET เอง (HTTPS) จึงไม่ต้องเปิด SAP ออกอินเทอร์เน็ต

## สิ่งที่ต้องมี

- เครื่อง Windows ในเครือข่ายที่ต่อ SAP ได้ และลง SAP DI API แล้ว
- Python 3.9 ขึ้นไป รุ่น bit เดียวกับ DI API (ปกติ 64-bit) และ `python -m pip install pywin32`
- ผู้ใช้ SAP ที่มี license ใช้ DI API แนะนำให้แยกบัญชีสำหรับงานนี้และให้สิทธิ์อ่านเท่านั้น

## ติดตั้ง

1. เข้า E-MET ฐาน **Demo** ด้วยบัญชี Admin เปิดเมนู **เทียบยอด SAP → การเชื่อมต่อ → สร้างรหัสเชื่อมต่อ** แล้วคัดลอกรหัส
2. คัดลอก `config.example.ini` เป็น `config.ini` แล้วแก้ค่า (ใช้ฐานทดสอบของ SAP ก่อน)
3. เปิด Command Prompt ในโฟลเดอร์นี้แล้วรันทีละคำสั่ง

```
python emet_sap_connector.py setup
python emet_sap_connector.py test
python emet_sap_connector.py sync
python emet_sap_connector.py schedule
```

`test` แสดงตัวอย่างยอดโดยไม่ส่งข้อมูล ส่วน `schedule` ตั้ง Task Scheduler ให้รัน `sync` ตามรอบใน `config.ini`

งานที่ตั้งไว้จะรันเฉพาะตอนที่บัญชี Windows นั้นเข้าสู่ระบบอยู่ ถ้าต้องการให้รันตลอด ให้เปิด Task Scheduler → **EMET SAP Stock Sync** → Properties → เลือก **Run whether user is logged on or not**

## ย้ายไปใช้ฐานจริง

สร้างรหัสเชื่อมต่อใหม่ในฐาน **Production** ของ E-MET แก้ `company` และ `environment = production` แล้วรัน `setup`, `test`, `sync` อีกครั้ง

## แก้ปัญหา

| อาการ | วิธีแก้ |
|---|---|
| `Invalid class string` | ยังไม่ได้ลง DI API หรือ Python คนละ bit กับ DI API |
| เชื่อมต่อ SAP ไม่ได้ทุกรุ่น | ถามรุ่น SQL Server จากผู้ดูแล SAP แล้วใส่ใน `sql_version` |
| `-132` หรือ SAP ไม่ยอมให้เข้าสู่ระบบ | ตรวจผู้ใช้ รหัสผ่าน และบริษัทโดยเข้า SAP Business One ด้วยค่าเดียวกัน แล้วรัน `setup` ใหม่ โปรแกรมลองเพียงครั้งเดียวและหยุด `sync` ตามรอบไว้เพื่อไม่ให้บัญชีถูกล็อก |
| เปิด `secrets.dat` ไม่ได้ | รันด้วยบัญชี Windows เดียวกับตอน `setup` หรือรัน `setup` ใหม่ |
| E-MET ตอบกลับ 401 | รหัสเชื่อมต่อถูกยกเลิกหรือสร้างใหม่ ให้รัน `setup` ด้วยรหัสล่าสุด |

ผลการทำงานทุกครั้งอยู่ใน `connector.log`
