# TAA Pro — Telegram Archive Analyzer (100% Local & Offline)

یک اپلیکیشن تحلیل آرشیو تلگرام با توان پردازشی بالا (Web Worker + WebAssembly)، کاملاً آفلاین و بدون هیچ وابستگی به CDN یا سرویس آنلاین.

## راه‌اندازی لوکال (با Vite)

```bash
npm install
npm run dev
```

یا برای ساخت نسخه نهایی (Production):

```bash
npm run build
npm run preview
```

## قابلیت‌های کلیدی
- پشتیبانی از چت‌های **۱ میلیون+ پیام** و پوشه‌های دارای **۱۰۰۰+ فایل HTML** (`messages*.html`) و `result.json` و `.zip`
- پشتیبانی کامل از **کشیدن و رها کردن مستقیم پوشه (Drag & Drop Folder)**
- هسته آماری **WebAssembly (`stats_core.wasm`)** برای Gini، Quantiles، آنتروپی شانون و Burstiness
- تفکیک دقیق کاربران **اینلاین‌بات (`via @bot`)** و جداسازی حساب‌های منتهی به `bot` از آمار انسانی
- **گراف تعاملات شناور ۶۰ فریم‌برثانیه (Force-Directed Canvas)** با قابلیت زوم، جابجایی، درگ گره‌ها و هایلایت شبکه همسایه‌ها
- خروجی **JSON سبک به تفکیک شخص** (تک‌فایل گروهی یا ZIP جداگانه برای هر شخص)
