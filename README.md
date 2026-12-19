# نبض چت (Nabz Chat)

پیام‌رسان خصوصی، لحظه‌ای و امن مبتنی بر وب (قابل اجرا روی GitHub Pages و متصل به Supabase) با پشتیبانی از تماس صوتی و تصویری WebRTC و سیستم مخاطبین کاملاً خصوصی.

## ساختار فایل‌ها
- `index.html`: ساختار رابط کاربری فارسی و راست‌به‌چپ (بدون Service Worker)
- `style.css`: استایل تم تیره مینیمال و ریسپانسیو برای دسکتاپ و موبایل
- `js/config.js`: تنظیمات `SUPABASE_URL` و `SUPABASE_ANON_KEY`
- `js/auth.js`: ثبت‌نام و ورود ساده با نام کاربری و رمز عبور + مدیریت پروفایل و آواتار
- `js/contacts.js`: جستجوی دقیق نام کاربری و سیستم درخواست اتصال خصوصی
- `js/call.js`: تماس صوتی و تصویری WebRTC با سیگنالینگ Supabase Realtime
- `js/app.js`: کنترلر اصلی چت ۱ به ۱، وضعیت آنلاین/آفلاین و مدیریت خطاهای شبکه
- `supabase_schema.sql`: اسکریپت کامل دیتابیس، RLS و Realtime برای Supabase

## راهنمای سریع راه‌اندازی

### ۱. تنظیم Supabase
1. در داشبورد پروژه Supabase وارد بخش **SQL Editor** شوید و محتوای فایل `supabase_schema.sql` را اجرا کنید.
2. وارد **Authentication → Providers → Email** شوید و گزینه **Confirm email** را **غیرفعال (OFF)** کنید تا ثبت‌نام بدون ایمیل واقعی بلافاصله کار کند.
3. از بخش **Project Settings → API** مقادیر **Project URL** و **anon public key** را کپی کنید.

### ۲. وارد کردن کلیدها در پروژه
فایل `js/config.js` را باز کرده و مقادیر `SUPABASE_URL` و `SUPABASE_ANON_KEY` را جایگزین کنید.

### ۳. انتشار روی GitHub Pages
1. تمام فایل‌ها (`index.html`، `style.css` و پوشه `js/`) را در ریپازیتوری GitHub خود قرار دهید.
2. از بخش **Settings → Pages** شاخه اصلی (`main`) را انتخاب کنید.
3. سایت روی آدرس HTTPS گیت‌هاب پیجز در دسترس خواهد بود (HTTPS برای دسترسی به میکروفون و دوربین در تماس‌های WebRTC ضروری است).
