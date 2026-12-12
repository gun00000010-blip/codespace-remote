# Codespace Remote

หน้าเว็บไฟล์เดียวสำหรับสั่ง **เปิด/ปิด GitHub Codespace จากมือถือ** ดูสถานะเครื่อง และกดเข้าแผงควบคุม (พอร์ต 8080) หรือจอ VNC (ผ่านแผงควบคุมที่ `/vnc/` ของพอร์ต 8080) ได้ทันทีเมื่อเครื่องเปิดอยู่

## สร้าง token

1. ไปที่ https://github.com/settings/personal-access-tokens/new (fine-grained token)
2. ตั้งวันหมดอายุ (Expiration)
3. Repository access: **Only select repositories** → เลือก `codespaces-cloud-desktop`
4. Repository permissions:
   - **Codespaces**: Read-only
   - **Codespaces lifecycle admin**: Read and write
   - ไม่ต้องให้สิทธิ์อื่น
5. กด Generate แล้วคัดลอก token

## ใช้งานบนมือถือ

1. เปิดหน้า GitHub Pages ของ repo นี้บนมือถือ
2. วาง token แล้วกด "บันทึก token"
3. กดเมนูเบราว์เซอร์ → **Add to Home Screen / เพิ่มลงในหน้าจอหลัก** เพื่อเปิดเหมือนแอป

หลังเปิดเครื่องใหม่ ถ้าแผงควบคุมไม่ขึ้น ให้เปิด Codespace ในเบราว์เซอร์แล้วตั้งพอร์ต 8080 เป็น Public (ห้ามเปิด 6080) ใหม่ในแท็บ PORTS

## ความปลอดภัย

- repo นี้เป็น public และมีแค่ไฟล์ HTML/CSS/JS **ไม่มี token อยู่ใน repo**
- token ถูกเก็บใน `localStorage` ของเบราว์เซอร์ผู้ใช้เท่านั้น และส่งตรงไปที่ `api.github.com` เท่านั้น (บังคับด้วย Content-Security-Policy)
- ใครได้มือถือที่บันทึก token ไว้ไปก็สั่งเปิด/ปิดเครื่องได้ ใช้เฉพาะมือถือส่วนตัว ตั้งวันหมดอายุ token และกด "ลบ token ออกจากเครื่องนี้" เมื่อเลิกใช้
