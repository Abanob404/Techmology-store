# تقرير التأمين — Technology Store (النسخة 23-11)

الشغل كله على فرع `security-hardening` (commit مستقل لكل بند).
**نتيجة الاختبارات الآلية: 67 من 67 ناجح** على MongoDB 8 حقيقي (replica set) محلي.
**ما اتجرّبش على Vercel الحقيقي ولا على موقعك الشغال** (ما عنديش وصول ليه). التحقق النهائي بيتم على preview (راجع خطة الإطلاق).

---

## 1) الملفات المتغيّرة حسب البند

| البند | الملفات |
|---|---|
| C1 | `server/index.js` |
| C2 | `server/index.js`, `admin.html` (حقل كلمة المرور الحالية), `admin.js` |
| C3 | `server/index.js` |
| C4 | `server/index.js`, `admin.html`, `admin.js` (حذف المسار والزر) |
| C5 | `server/index.js` |
| C6 | `admin.js`, `app.js` |
| H1, H2 | `server/index.js`, `admin.js` |
| H3, H4 | `server/index.js` |
| H5 | `vercel.json`, `server/index.js` (`/api/csp-report`) |
| M1, M2, M3, M4, M5, M6, M8, M9 | `server/index.js` (+ `admin.html` robots كان موجود أصلاً) |
| M7 | `package.json`, `server/package.json`, `vendor/*` (جديد), 5 ملفات HTML, `admin.js`, `vercel.json` |
| R1–R7 | `server/index.js`, `admin.js` (R3) |
| P1, P3 | `server/index.js` (Vary فقط), `index.html` |
| P5 | `server/index.js` |
| Q3 | `package.json`, `.github/workflows/ci.yml`, `scripts/run-tests.js` |
| اختبارات | `tests/helpers/server.js`, `tests/security/*.test.js` (20 ملف) |

الـpatch الكامل: `security-hardening.patch`.

---

## 2) إزاي تختبر كل إصلاح يدوياً

كل الأوامر على preview أو محلياً. استبدل `$BASE` بالرابط.

- **C1:** سجّل دخول بحساب فيه 2FA وخد `tempToken`. بعدين:
  `curl -s -o /dev/null -w "%{http_code}" -H "Authorization: Bearer $TEMP" $BASE/api/admin/users`
  **المتوقع:** 401. وإعادة استخدام نفس التوكن في `/api/admin/login/2fa` بعد نجاح الأولى: 401.
- **C2:** من حساب `manage_users` فقط:
  `curl -X PUT $BASE/api/admin/users/<id-نفسك> -H "Authorization: Bearer $T" -H "Content-Type: application/json" -d '{"permissions":["all"]}'`
  **المتوقع:** 403. وتغيير باسورد المالك: 403.
- **C3:** ارفع ملف نسخة فيه منتج `"price":"abc"` على `/api/restore`. **المتوقع:** 400 والبيانات زي ما هي.
- **C4:** `curl -X DELETE $BASE/api/emergency-clean -H "Authorization: Bearer $T"` **المتوقع:** 404.
- **C5:** `curl -X POST $BASE/api/analytics/track -H "Content-Type: application/json" -d '{"type":"__proto__","productId":"x"}'` **المتوقع:** 400.
- **C6:** من لوحة الإدارة أنشئ قسماً اسمه `"><img src=x onerror=alert(1)>`. **المتوقع:** يظهر كنص عادي ولا يحصل `alert`.
- **H1:** اعمل logout ثم `curl -H "Authorization: Bearer $OLD" $BASE/api/products` **المتوقع:** المنتجات الظاهرة فقط. و`GET /api/settings` ما فيهاش `posApiKey`.
- **H2:** `curl "$BASE/api/pos/ping?x-pos-api-key=KEY"` **المتوقع:** 401. بالهيدر `-H "x-pos-api-key: KEY"` **المتوقع:** 200.
- **H3:** كرر نفس الطلب 41 مرة على `/api/push/latest`. **المتوقع:** 429 من الطلب 41.
- **H4:** 5 كلمات سر غلط من IP واحد ثم الصحيحة من نفس الـIP: 429. من IP تاني: 200.
- **H5:** `curl -sI $BASE/ | grep -i "x-frame-options\|content-security-policy\|x-content-type"` **المتوقع:** الهيدرز موجودة. نفس الشيء على `/admin` و`/app.js`.
- **M1:** `curl -X POST $BASE/api/orders -H "Content-Type: application/json" -d '{"customerName":"a","customerPhone":"01000000000","customerAddress":"x","items":[{"sku":{"$ne":null},"quantity":1}]}'` **المتوقع:** 400.
- **M3:** `curl -X POST $BASE/api/orders -H "Content-Type: application/json" -d '{bad'` **المتوقع:** JSON `{"message":"طلب غير صالح"}` وليس صفحة HTML.
- **M6:** `curl -sI $BASE/api/settings | grep -i x-powered-by` **المتوقع:** مفيش. و`/robots.txt` من غير أي سطر admin.
- **M9:** `curl -s -o /dev/null -w "%{http_code}" $BASE/api/cron/backup` **المتوقع:** 401.
- **R3:** سجّل دخول بالمالك قبل تفعيل 2FA. **المتوقع:** لوحة الإدارة تحوّلك لصفحة النظام وباقي الطلبات ترجع 403 بـ`MFA_SETUP_REQUIRED`.

**النتيجة اللي شفتها:** كل نقطة فوق اتغطت باختبار آلي ونجح (راجع القسم 3). أنا ما شغّلتش أوامر curl على موقعك الحقيقي.

---

## 3) تشغيل الاختبارات

```bash
npm install && npm --prefix server install
export MONGODB_TEST_URI='mongodb://127.0.0.1:27017/?replicaSet=rs0'   # أي MongoDB بـ replica set
npm test
```

- من غير `MONGODB_TEST_URI` الاختبارات اللي محتاجة DB بتتخطى نفسها (skip).
- النتيجة عندي: `tests 67, pass 67, fail 0`.
- **اختبار C6** بيحمّل صفحات المتجر والأدمن الحقيقية في jsdom مع بيانات خبيثة في الداتابيز. على النسخة الأصلية حقن عناصر `<img>` و`<svg>` وروابط `javascript:` في لوحة الإدارة، وعلى النسخة المصلحة النتيجة صفر.
- `npm run audit:high` على الجذر: 0 ثغرات. وعلى `server/`: 0 high/critical (باقي 2 moderate في `nodemon` وهو أداة تطوير فقط).

---

## 4) اللي ما اتغيّرش أو اتغيّر جزئياً (وليه)

| البند | الحالة | السبب |
|---|---|---|
| M1 `mongoose.set('sanitizeFilter', true)` | **ما اتفعّلش** | جرّبته فعلاً وكسر استعلامات سليمة (تذاكر 2FA، إلغاء الجلسات) لأنه بيحوّل `{$gt:..}` لـ`$eq`. اتعوّض بالتحقق من الأنواع + حذف مفاتيح `$` والنقطة من الـbody والـquery (POS مستثنى لأن شكل بياناته ملك برنامج الكاشير) |
| C5 مفاتيح فيها `.` | جزئي | أسماء الصفحات زي `index.html` بتحتوي نقطة وبياناتك الحالية كده، فسمحت بالنقطة في `page` فقط (regex صارم + رفض `..`). `productId` ومفاتيح الـmetadata بدون نقط |
| C3 النسخة السحابية قبل الاستعادة | جزئي | بتتاخد لو Cloudinary مضبوط، وإلا بتتاخد نسخة في الذاكرة بس للتراجع التلقائي |
| H5 CSP | جزئي | الجزء الآمن (`frame-ancestors`, `object-src`, `base-uri`, `form-action`) **مفعّل**. السياسة الكاملة **Report-Only** لأن الموقع فيه مئات الـ`onclick` المضمّنة. بعد أسبوع تقارير ننقل الـhandlers لملفات ونفعّل الصارم |
| H5 `Access-Control-Allow-Origin: *` على الملفات الثابتة | ما اتغيّرش | مش جاي من `vercel.json` (ده default لـVercel للملفات الثابتة العامة، من غير credentials) |
| M7 Material Symbols (Google Fonts) | ما اتغيّرش | الخط بيتحمّل من `fonts.googleapis.com`. اتحدد في الـCSP. ممكن استضافته محلياً لاحقاً |
| M7 `nodemon` (2 moderate) | ما اتغيّرش | أداة تطوير مش بتتثبّت في الإنتاج |
| P1 | جزئي | الكود الأصلي كان فيه كاش (`s-maxage=45` للزوار و`no-store` للأدمن) فأبقيته وأضفت `Vary: Authorization` بس. ما عملتش pagination لأن الواجهة الحالية بتعتمد على القائمة كاملة |
| P2 (minify/bundle) | **ما اتعملش** | يغيّر ملفات التسليم كلها ومحتاج اختبار متصفح حقيقي |
| P3 | جزئي | `index.html` اتصلح. صفحات المنتجات SSR كانت أصلاً بروابط مطلقة. ما فحصتش بمصحّحي واتساب وفيسبوك |
| P4 (نسخة أسبوعية خارجية) | **ما اتعملش** | محتاج حساب تخزين خارجي (S3/R2/Drive) من عندك |
| P4b (uptime / Sentry) | **ما اتعملش** | محتاج حسابك |
| Q1 (تقسيم `index.js`) | **ما اتعملش** | بند اختياري ويفضّل بعد نشر وتأكيد كل اللي فوق |
| Q2 | جزئي | اختبارات المصادقة والـrestore والـescape موجودة. **اختبار حساب السعر والكوبونات والشحن ما اتكتبش** |
| R8 | **ما فيش حاجة أحذفها** | الملف `instinct-verify.txt` مش موجود في الأرشيف ولا له مدخل في `vercel.json`. لو موجود عندك على الريبو احذفه |
| R9 فحص تاريخ git | **ما اتعملش** | الأرشيف ما فيهوش `.git`. فحصت الملفات الحالية: مفيش أسرار فيها و`.env.example` فاضي. فاحذر إنك لازم تفحص تاريخ الريبو بنفسك: `git log -p -S posApiKey` |
| C6 | فحص يدوي + آلي | راجعت كل `innerHTML` في الملفات بماسح آلي ثم يدوياً، لكن ده مش ضمان لغياب كل حالة. التغطية بالاختبار على صفحات المتجر والأدمن الرئيسية |

---

## 5) متغيرات Vercel

**أضف:**
- `ALERT_WEBHOOK_URL` — رابط webhook (Slack/Discord/جسر Telegram) للتنبيهات
- `UPSTASH_REDIS_REST_URL`, `UPSTASH_REDIS_REST_TOKEN` — اختياري. من غيرهم الـlimiter بيشتغل على MongoDB
- `CORS_ORIGINS` — لو عندك دومين مخصص (قائمة صريحة، مفيش wildcard)
- `ADMIN_2FA_ENFORCE` — **فقط عند الطوارئ**: `off` يوقف إلزام 2FA مؤقتاً

**لازم تكون بالشروط دي (وإلا السيرفر بيرفض أو بيحذّر):**
- `JWT_SECRET` ≥ 32 حرف عشوائي. **لو أقصر أو قيمة افتراضية، كل مسارات الإدارة بتقف (503)**
- `POS_API_KEY` ≥ 32، و`CRON_SECRET` مضبوط (≥ 24)
- `ADMIN_PASSWORD` ≥ 12 حرف (بيُستخدم فقط عند إنشاء أول مدير)

**غيّر (Rotate) بعد النشر:**
1. `POS_API_KEY` (واحدة من لوحة الإدارة، وحدّثها في برنامج الكاشير)
2. `JWT_SECRET` (هيطلّع الكل من الجلسات)
3. كلمة سر المالك (`ADMIN_PASSWORD` + غيّرها من الإعدادات)
4. `CRON_SECRET`
5. `CLOUDINARY_API_SECRET` (+ الـ`API_KEY`) لو كانت اتشاركت أو اتحطت في أي ريبو
6. `MONGODB_URI` (باسورد مستخدم الداتابيز) لو الملفات شُورِكت

---

## 6) تغييرات هتلاحظها

- **الإعدادات:** خانة "كلمة المرور الحالية" إلزامية لتغيير الباسورد، والحد الأدنى 10 أحرف (12 لأول مدير من الـenv).
- **زر "التنظيف الطارئ" اتشال** من لوحة الإدارة.
- **المالك ومدير المستخدمين ومدير النسخ الاحتياطي** لازم يفعّلوا 2FA. أول دخول بيحوّلهم لصفحة النظام وباقي اللوحة مقفولة لحد ما يفعّلوه.
- **مدير المستخدمين** مبقاش يقدر يمنح صلاحية هو نفسه ما يملكهاش، ولا يعدّل المالك.
- **برنامج الكاشير (POS)** لازم يبعت المفتاح في الهيدر `x-pos-api-key` (مش في الـquery). ومفتاح جديد لازم يكون 32 حرف+. المفتاح القديم الأقصر لسه شغال لحد ما تغيّره.
- **مفتاح POS** مبقاش بيظهر في الإعدادات (بيظهر قناع بآخر 4 أحرف). اتركه فاضي للإبقاء عليه.
- **الاستعادة** بتسيب الجداول اللي مش في الملف زي ما هي (كانت بتمسحها)، وبتفشل بـ400 لو فيه سجل غير صالح.
- **النسخ الاحتياطية** مبقتش تحتوي مفتاح POS.
- **الدخول:** القفل بقى لكل (مستخدم + IP). 5 محاولات غلط من IP واحد بتقفل الـIP ده فقط 15 دقيقة. المالك من مكان تاني مش متأثر.
- **التتبع:** رقم الطلب بقى بـ6 أرقام عشوائية بدل 4، وتتبع الطلبات/المرتجعات محدود 10 مرات كل 10 دقائق لكل IP.
- **الأخطاء:** مفيش `err.message` في الردود، ورسالة JSON عامة بدل صفحة HTML.
- **المكتبات** (Font Awesome, PapaParse, ExcelJS, FileSaver) بتتحمّل من `/vendor` على موقعك بدل cdnjs.
- **أي تعطيل لحقن بيانات** في الـanalytics بيرجع 400 بدل ما كان بيقبل أي شيء.

---

## 7) خطة الإطلاق

1. ارفع الفرع على Vercel كـ**Preview** (مش production).
2. على الـpreview:
   - اضبط الـenv (القسم 5) وتأكد إن `JWT_SECRET` ≥ 32.
   - `curl -sI` على `/`, `/admin`, `/app.js` وتأكد من الهيدرز (H5). لو ما ظهرتش، الـ`routes` الأولى في `vercel.json` ما اتطبقتش وراسلني.
   - سجّل دخول، فعّل 2FA، جرّب المنتجات والطلب والتصدير وCSV import والأيقونات.
   - جرّب POS بالمفتاح في الهيدر.
   - افتح المتجر وراقب Vercel logs لرسائل `CSP-REPORT` أسبوعاً.
3. لو كل حاجة تمام → ادمج وانشر على **Production**.
4. غيّر الأسرار (القسم 5). المفتاح الجديد لـPOS لازم يتحدّث في برنامج الكاشير.
5. احذف `instinct-verify.txt` لو موجود عندك، وأعد النشر.
6. بعد أسبوع تقارير CSP: انقل الـhandlers المضمّنة لملفات وفعّل السياسة الكاملة.
