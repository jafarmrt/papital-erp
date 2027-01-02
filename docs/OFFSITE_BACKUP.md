# رونوشت رمزگذاری‌شده پشتیبان در گوگل‌درایو و هشدارهای سرور

> نسخه ۱۰.۰.۳ تا ۱۰.۰.۶ (O-02 و O-03 نقشه راه نسخه ۱۰؛ TD-957، TD-1020، TD-1021). این راهنما کارهای یک‌باره روی سرور را می‌گوید. همه دستورها روی سرور و با کاربری اجرا می‌شوند که سرویس با آن کار می‌کند (روی سرورهای پیش از نسخهٔ ۱۱.۴ `root`). نصب تازه از نسخهٔ ۱۱.۴ سرویس و کارهای شبانه را با کاربر سیستمی `papital` اجرا می‌کند؛ آنجا دستورهای `rclone` را با `sudo -u papital -H` آغاز کنید (مثلاً `sudo -u papital -H rclone config`) تا پیکربندی در خانهٔ همان کاربر (`/var/lib/papital`) بماند. کاربر سرویس را این دستور می‌گوید: `systemctl show -p User --value papital-erp` (خالی یعنی `root`).

## آنچه خودکار انجام می‌شود

- **هر شب ساعت ۲:۳۰ (به وقت سرور):** `scripts/backup.sh` پشتیبان کامل می‌گیرد (پایگاه‌داده، فهرست محتوا، پیوست‌ها) و آن را بررسی می‌کند. سپس `scripts/backup-offsite.sh` پشتیبان را همراه فایل `.env` به گوگل‌درایو می‌فرستد.
- **رمزگذاری:** پیش از ارسال، rclone نام و محتوای هر فایل را روی خود سرور رمزگذاری می‌کند. گوگل فقط فایل‌های ناخوانا می‌بیند. اسکریپت به هر مقصدی جز یک remote از نوع `crypt` چیزی نمی‌فرستد.
- **کلید رمز اسرار:** فایل `.env` کلید `ERP_SECRETS_KEY` را دارد. بدون این کلید، رمز نوبیتکس پرسنل و کلیدهای ووکامرس و وب‌هوک روی سرور تازه خوانده نمی‌شوند. این کلید همراه هر رونوشت شبانه، رمزگذاری‌شده، در درایو است.
- **نگه‌داری:** رونوشت‌های درایو ۳۰ روز می‌مانند (`OFFSITE_RETENTION_DAYS`) و پشتیبان‌های روی سرور هم ۳۰ روز.
- **پشتیبان ماهانه (هر شب ساعت ۵:۳۰):** `scripts/backup-monthly.sh` نخستین پشتیبان سالم هر ماه شمسی را جدا نگه می‌دارد: ۱۲ ماه آخر در `/var/backups/erp/monthly` و رمزگذاری‌شده در درایو (۴۰۰ روز). نخستین پشتیبان فروردین، پشتیبان سالانه است و هیچ اسکریپتی آن را پاک نمی‌کند. شب‌های دیگر فقط نگاه می‌کند. گزارش: `logs/backup-monthly.log`.
- **هر پنج دقیقه:** `scripts/monitor.sh` سرور را بررسی می‌کند و در این حالت‌ها پیام می‌فرستد:
  - برنامه پاسخ نمی‌دهد؛
  - دیسک بیش از ۸۵ درصد پر است؛
  - آخرین پشتیبان شبانه یا رونوشت درایو بیش از ۲۶ ساعت پیش بوده است؛
  - رویداد ناموفقی در صف خطا مانده است، یا رویدادی در پردازش گیر کرده است؛
  - بررسی شبانهٔ پشتیبان ناموفق بوده، چیزی بدتر از آخرین شب سالم یافته، یا بیش از ۳۶ ساعت اجرا نشده است (از نسخهٔ ۱۰.۳.۲۱).
  - پشتیبان ماهانه گرفته یا فرستاده نشده است، یا کارش ۳۶ ساعت است به پایان نرسیده یا هیچ گزارشی نداده است؛
  - سایت فروشگاه (سرویس `papital-storefront`) به `/healthz` پاسخ نمی‌دهد (از فاز ۱۰ نسخهٔ ۱۲؛ فقط روی سروری که سایت را دارد، یا با `MONITOR_SITE_URL`).
- **هر شب ساعت ۱ (از نسخه ۱۰.۲.۳۱):** `scripts/backup-media-offsite.sh` اصل تصویرها و فیلم‌های تازهٔ کتابخانه تصاویر را با همان rclone و همان رمزگذاری به درایو می‌فرستد (گام ۴). پشتیبان شبانه کتابخانه را به خاطر حجمش ندارد.
- هر مشکل یک بار گزارش می‌شود. اگر برطرف نشود، هر ۶ ساعت یادآوری می‌شود، و وقتی برطرف شد یک پیام «برطرف شد» می‌آید.

## گام ۱: زمان‌بندی (یک بار، روی سرورهای نصب‌شده پیش از نسخه ۱۰.۰.۱)

```bash
cd /opt/papital-erp
SVC_USER="$(systemctl show -p User --value papital-erp)"; SVC_USER="${SVC_USER:-root}"
sudo bash scripts/install-ops-cron.sh "$SVC_USER"
```

این دستور فایل `/etc/cron.d/papital-erp` را می‌سازد و فایل قدیمی `/etc/cron.d/papital-erp-backup` را، اگر باشد، برمی‌دارد. خروجی دو کار در `logs/backup.log` و `logs/monitor.log` نوشته می‌شود. نصب تازه با `install.sh` این گام را خودش انجام می‌دهد.

## گام ۲: اتصال یک‌باره به گوگل‌درایو

به rclone روی سرور و یک رایانه با مرورگر نیاز دارید (برای ویندوز، فایل zip را از rclone.org/downloads بگیرید و باز کنید؛ نصب لازم نیست).

```bash
sudo apt-get install -y rclone
rclone config
```

1. `n` (remote تازه)، نام: `gdrive`، نوع: `drive`.
2. `client_id` و `client_secret`: شناسهٔ خودتان را وارد کنید (بخش «شناسهٔ گوگلِ خودتان» پایین‌تر). شناسهٔ مشترک rclone که با خالی گذاشتن این دو به کار می‌رود، به گفتهٔ سازندگان rclone کنار گذاشته می‌شود و پس از آن ارسال می‌ایستد.
3. دامنه دسترسی (scope): گزینه `drive.file`. با این گزینه rclone فقط فایل‌هایی را می‌بیند که خودش ساخته است.
4. پرسش‌های بعدی را با پیش‌فرض رد کنید تا به «Use web browser to automatically authenticate» برسید و `n` بزنید.
5. rclone یک دستور `rclone authorize "drive" "…"` چاپ می‌کند. همان را روی رایانه خودتان اجرا کنید. مرورگر باز می‌شود؛ با حساب گوگلی وارد شوید که پشتیبان‌ها باید در آن بمانند و اجازه بدهید. متنی که rclone روی رایانه چاپ می‌کند را در سرور جای‌گذاری کنید.
6. «Configure this as a Shared Drive»: `n`. سپس `y` برای تأیید.

حالا remote رمزگذار را بسازید:

1. دوباره در `rclone config`: `n`، نام: `papital-crypt`، نوع: `crypt`.
2. remote: `gdrive:papital-erp-backup`.
3. filename_encryption: `standard`؛ directory_name_encryption: `true`.
4. رمز (password): `g` برای ساختن رمز تصادفی، طول ۲۵۶، و `y`. **رمز چاپ‌شده را همین حالا نگه دارید** (پایین‌تر را ببینید).
5. رمز دوم (password2، salt): باز هم `g`، ۲۵۶ و `y`. **این را هم نگه دارید.**
6. `y` و سپس `q`.

مقصد را در `.env` بنویسید و یک پشتیبان آزمایشی بگیرید:

```bash
echo 'BACKUP_RCLONE_REMOTE=papital-crypt:' >> /opt/papital-erp/.env
SVC_USER="$(systemctl show -p User --value papital-erp)"; SVC_USER="${SVC_USER:-root}"
sudo -u "$SVC_USER" -H bash /opt/papital-erp/scripts/backup.sh
sudo -u "$SVC_USER" -H rclone ls papital-crypt:
```

باید چهار فایل `erp_daily_…` (dump، manifest، uploads و env) را ببینید. در خود گوگل‌درایو، پوشه `papital-erp-backup` فقط نام‌های درهم دارد.

### شناسهٔ گوگلِ خودتان

یک بار، در مرورگر و با همان حساب گوگلی که پشتیبان‌ها در آن می‌مانند:

1. در [console.cloud.google.com](https://console.cloud.google.com) یک پروژه بسازید (مثلاً `papital-backup`) و در «APIs & Services»، «Google Drive API» را روشن کنید (Enable).
2. در «OAuth consent screen» نوع External را انتخاب کنید، یک نام و ایمیل خودتان را بنویسید و در «Data Access» دامنهٔ `…/auth/drive.file` را بیفزایید.
3. در «Audience» دکمهٔ «Publish app» را بزنید. اگر برنامه در حالت Testing بماند، دسترسی پس از هفت روز باطل می‌شود و ارسال شبانه می‌ایستد.
4. در «Clients»، «Create client» و نوع «Desktop app». `Client ID` و `Client secret` را نگه دارید؛ در گام ۲ بالا وارد می‌شوند. `Client secret` مثل رمز است.

**سروری که با شناسهٔ خالی راه افتاده است:** `rclone config`، سپس `e`، سپس `gdrive`؛ `client_id` و `client_secret` تازه را وارد کنید، بقیه را با پیش‌فرض رد کنید و اجازه را دوباره بدهید. دو چیز را بدانید:

- دسترسی `drive.file` فقط پرونده‌های همان شناسه را می‌بیند. پس rclone پوشهٔ تازه‌ای با همان نام می‌سازد و رونوشت‌های پیشین را دیگر نمی‌بیند. آن‌ها در درایو می‌مانند و با همان رمزها باز می‌شوند. پس از یک ماه می‌توانید پوشهٔ پیشین را در مرورگر پاک کنید: همان که تازه‌ترین پرونده‌اش قدیمی‌تر است.
- کتابخانهٔ تصاویر یک بار از نو کامل فرستاده می‌شود. برای فرستادن دوبارهٔ پشتیبان‌های ماهانه این را اجرا کنید: `sudo sh -c 'rm -f /var/backups/erp/monthly/*.offsite_ok'`

سپس یک پشتیبان بگیرید و ببینید چهار فایل تازه می‌آیند (دستور پایان گام ۲).

### کجا نگه دارید

دو رمز crypt و یک نسخه از `ERP_SECRETS_KEY` (از `.env`) را **بیرون از سرور** نگه دارید:

- در یک مدیر رمز (مثل Bitwarden)؛
- و روی یک برگه چاپی، جایی امن و جدا از رایانه.

بدون دو رمز crypt هیچ رونوشتی در درایو باز نمی‌شود، و کسی هم نمی‌تواند آن‌ها را از روی درایو بازیابی کند. فایل پیکربندی rclone (`~/.config/rclone/rclone.conf`) رمزها را فقط مبهم (obscured) نگه می‌دارد، نه رمزگذاری‌شده. پس این فایل را هم مثل `.env` خصوصی نگه دارید.

## گام ۳: کانال هشدار

یکی از این دو، یا هر دو، را در `.env` بنویسید.

**ربات بله** (پیش‌فرض؛ برای ربات تلگرام همین گام‌ها را انجام دهید و `ALERT_BOT_API=https://api.telegram.org` را هم بیفزایید):

1. در بله با `@botfather` گفت‌وگو کنید، `/newbot` بفرستید و نشانه (توکن) ربات را بگیرید.
2. به ربات تازه یک پیام بدهید و سپس روی سرور این را اجرا کنید:
   ```bash
   read -rsp 'bot token: ' BOT_TOKEN; echo     # نشانه را بچسبانید؛ دیده نمی‌شود و در تاریخچه نمی‌ماند
   printf 'url = "https://tapi.bale.ai/bot%s/getUpdates"\n' "$BOT_TOKEN" | curl -s --config -
   unset BOT_TOKEN
   ```
   عدد `chat` → `id` را بردارید.
3. در `.env`:
   ```
   ALERT_BOT_TOKEN=<TOKEN>
   ALERT_CHAT_ID=<id>
   ```

**دو ربات با هم (مثلاً بله و تلگرام):** ربات دوم را با همان گام‌ها بسازید و با این سه کلید در `.env` بنویسید. هر ربات جداگانه فرستاده می‌شود، پس اگر یکی در دسترس نباشد، پیام از دیگری می‌رسد. نشانی پیش‌فرض ربات دوم هم بله است، پس برای تلگرام خط `ALERT_BOT2_API` را حتماً بنویسید:

```
ALERT_BOT2_TOKEN=<TOKEN>
ALERT_BOT2_CHAT_ID=<id>
ALERT_BOT2_API=https://api.telegram.org
```

برای گرفتن `id` در تلگرام، همان سه خط را با `https://api.telegram.org/bot%s/getUpdates` به جای نشانی بله اجرا کنید.

**ایمیل از راه Gmail:** در حساب گوگل، تأیید دومرحله‌ای را روشن کنید و یک «App password» بسازید. سپس:

```
ALERT_SMTP_URL=smtps://smtp.gmail.com:465
ALERT_SMTP_USER=<you>@gmail.com
ALERT_SMTP_PASSWORD=<app password>
ALERT_EMAIL_TO=<you>@gmail.com
```

`METRICS_TOKEN` را `update.sh` خودش به `.env` می‌افزاید؛ اگر هشدار «وضعیت صف رویدادها خوانده نشد (METRICS_TOKEN).» آمد، با به‌روزرسانی بعدی برطرف می‌شود. کانال هشدار را این‌گونه آزمایش کنید:

```bash
sudo systemctl stop papital-erp; /opt/papital-erp/scripts/monitor.sh; sudo systemctl start papital-erp
sleep 60; /opt/papital-erp/scripts/monitor.sh
```

باید یک پیام «برنامه پاسخ نمی‌دهد» و سپس «برطرف شد» برسد. `sudo bash scripts/go-live-verify.sh` هم وجود رونوشت بیرونی، کانال هشدار و زمان‌بندی را بررسی می‌کند.

## گام ۴: رونوشت کتابخانه تصاویر (از نسخه ۱۰.۲.۳۱)

کتابخانه تصاویر (عکس و فیلم کالاها، پوشه `media-library`) در پشتیبان شبانه نیست. این گام اصل پرونده‌های آن را هر شب رمزگذاری‌شده به همان درایو می‌فرستد. برنامه یا رمز تازه‌ای لازم نیست؛ همان remote گام ۲ به کار می‌رود.

1. اگر گام ۲ را پیش‌تر انجام داده‌اید، فقط مقصد را در `.env` بنویسید. این سه خط را همان‌طور اجرا کنید؛ اگر خط `MEDIA_RCLONE_REMOTE=` از پیش باشد آن را درست می‌کند و دو بار اجرا کردنش هم بی‌خطر است:
   ```bash
   cd /opt/papital-erp && sudo sed -i -e '$a\' .env
   if sudo grep -q '^MEDIA_RCLONE_REMOTE=' .env; then sudo sed -i 's#^MEDIA_RCLONE_REMOTE=.*#MEDIA_RCLONE_REMOTE=papital-crypt:#' .env
   else echo 'MEDIA_RCLONE_REMOTE=papital-crypt:' | sudo tee -a .env >/dev/null; fi
   ```
   اگر گام ۲ را هنوز انجام نداده‌اید، نخست آن را انجام دهید.
2. زمان‌بندی را یک بار دوباره بنویسید تا کار تازه در آن بیاید (ساعت‌های دیگر همان می‌مانند):
   ```bash
   cd /opt/papital-erp
   SVC_USER="$(systemctl show -p User --value papital-erp)"; SVC_USER="${SVC_USER:-root}"
   sudo bash scripts/install-ops-cron.sh "$SVC_USER"
   ```
3. یک بار دستی اجرا کنید و نتیجه را ببینید:
   ```bash
   sudo -u "$SVC_USER" -H bash /opt/papital-erp/scripts/backup-media-offsite.sh
   sudo -u "$SVC_USER" -H rclone size papital-crypt:media-library
   ```
   بار نخست همه کتابخانه فرستاده می‌شود و ممکن است ساعت‌ها طول بکشد؛ از آن پس هر شب فقط پرونده‌های تازه می‌روند. اگر اجرای پیشین هنوز تمام نشده باشد، اجرای بعدی خودش کنار می‌کشد.

پرونده‌ها زیر پوشه `media-library` همان درایو می‌مانند و پشتیبان‌های شبانه جدا در سر درایو. نسخه‌های سبک و کوچک فرستاده نمی‌شوند، چون از اصل دوباره ساخته می‌شوند. پرونده‌ای که در برنامه پاک شود در درایو می‌ماند. اگر حجم از ۱۵ گیگابایت رایگان گوگل بیشتر شد، به فضای بیشتر (Google One) نیاز است.

صفحه سلامت سامانه، در کارت «کتابخانه تصاویر»، زمان آخرین رونوشت کامل را نشان می‌دهد. اگر ارسال ناموفق باشد یا دو شب کامل نشود، کارت هشدار می‌دهد. گزارش هر شب در `logs/media-offsite.log` است. از نسخهٔ ۱۱ (O7)، پایش پنج‌دقیقه‌ای (`scripts/monitor.sh`) هم وقتی ارسال یک شب ناموفق باشد یا آخرین رونوشت کامل از ۲۶ ساعت (`MONITOR_BACKUP_MAX_AGE_HOURS`) کهنه‌تر شود، به بله، تلگرام یا ایمیل هشدار می‌دهد.

اگر بررسی هر شب برای یک پرونده ناموفق می‌شود (گزارش نام پرونده رمزنگاری‌نشده را با «ERROR» نشان می‌دهد)، نسخه خراب آن را از درایو پاک کنید و دوباره اجرا کنید تا از نو فرستاده شود:

```bash
SVC_USER="$(systemctl show -p User --value papital-erp)"; SVC_USER="${SVC_USER:-root}"
sudo -u "$SVC_USER" -H rclone deletefile papital-crypt:media-library/originals/<مسیر پرونده در گزارش>
sudo -u "$SVC_USER" -H bash /opt/papital-erp/scripts/backup-media-offsite.sh
```

## گام ۵: نسخهٔ دوم، دور از دسترس سرور

سرور می‌تواند رونوشت‌هایی را که خودش به درایو فرستاده پاک کند. این گام هر هفته آخرین رونوشت را در پوشهٔ دیگری از همان درایو کپی می‌کند که دسترسی سرور به آن نمی‌رسد: دامنهٔ `drive.file` فقط پرونده‌هایی را نشان می‌دهد که خود rclone ساخته است. کپی را یک اسکریپت کوچک در حساب گوگل خودتان می‌سازد، نه سرور. پرونده‌ها رمزگذاری‌شده می‌مانند.

1. با همان حساب گوگل به [script.google.com](https://script.google.com) بروید و «New project» را بزنید.
2. متن آنجا را پاک کنید و همهٔ متن [`scripts/ops/drive-second-copy.gs`](../scripts/ops/drive-second-copy.gs) را بچسبانید و ذخیره کنید.
3. از فهرست بالای صفحه `setup` را انتخاب کنید و «Run» را بزنید. گوگل اجازه می‌خواهد. چون اسکریپت مال خودتان است، در پیام هشدار «Advanced» و سپس رفتن به پروژه را بزنید و اجازه بدهید.
4. در درایو پوشهٔ `papital-erp-second-copy` را ببینید: پوشه‌ای با تاریخ امروز و دست‌کم چهار فایل در آن.

از آن پس هر روز حدود ساعت ۹ اجرا می‌شود. پنج نسخهٔ هفتگی آخر و نخستین نسخهٔ هر یک از ۱۲ ماه آخر می‌مانند. اگر دو روز پشتیبانی به درایو نرسد یا کپی ناموفق باشد، به ایمیل همان حساب خبر می‌دهد؛ پس اگر سرور یکسره از کار افتاده باشد هم باخبر می‌شوید. برای خاموش کردن، در همان پروژه بخش «Triggers» کار `dailyRun` را پاک کنید.

کتابخانهٔ تصاویر در این نسخه نیست. حساب گوگل را هم با تأیید دومرحله‌ای نگه دارید، چون هر دو نسخه در همان حساب‌اند.

## تمرین بازیابی از درایو (سالی دو بار)

بررسی شبانه پشتیبانِ روی همین سرور را می‌آزماید. این تمرین، رونوشت درایو را: آخرین رونوشت را می‌آورد، رمزش را باز می‌کند، در یک پایگاه‌دادهٔ آزمایشی بازیابی می‌کند، می‌سنجد `.env` آن همان `ERP_SECRETS_KEY` سرور را دارد و هر چه آورده پاک می‌کند. به پایگاه‌دادهٔ اصلی دست نمی‌زند.

```bash
cd /opt/papital-erp
sudo bash scripts/restore-offsite-drill.sh
sudo bash scripts/restore-offsite-drill.sh --kept-passwords
```

دستور دوم دو رمز crypt را می‌پرسد (هنگام تایپ دیده نمی‌شوند) و فقط با همان‌ها باز می‌کند. موفقیتش یعنی رمزهایی که بیرون از سرور نگه داشته‌اید درست‌اند. با `--kind monthly` یا `--kind yearly` پشتیبان ماهانه یا سالانه آزموده می‌شود. زمان آخرین تمرین موفق در `logs/offsite-drill.json` است.

## سرویس با کاربر محدود (سرورهایی که با root نصب شده‌اند)

نصب تازه سرویس را با کاربر `papital` اجرا می‌کند. سرور پیشین را این اسکریپت به همان چیدمان می‌برد. دستور نخست فقط بررسی می‌کند و چیزی را عوض نمی‌کند:

```bash
cd /opt/papital-erp
sudo bash scripts/move-service-user.sh
sudo bash scripts/move-service-user.sh --apply
sudo bash scripts/move-service-user.sh --rollback
```

`--apply` برنامه را چند ثانیه می‌ایستاند، پوشه‌هایی را که برنامه در آن‌ها می‌نویسد به `papital` می‌دهد، پیکربندی rclone را برای او کپی می‌کند، زمان‌بندی را با او می‌نویسد و در پایان یک پشتیبان می‌گیرد. اگر هر مرحله‌ای ناموفق باشد خودش چیدمان پیشین را برمی‌گرداند. `--rollback` هر زمان بعد هم همین کار را می‌کند. پس از برگشت، ارسال به درایو با پیکربندی rclone خود root انجام می‌شود؛ اگر در این میان دسترسی درایو را برای `papital` از نو ساخته‌اید، برای root هم بسازید. داده، پایگاه‌داده، nginx، SSH و سایت دست نمی‌خورند. پس از آن دستورهای `rclone` این راهنما را با `sudo -u papital -H` آغاز کنید.

## بازیابی روی سرور تازه

همهٔ دستورهای این بخش را روی سرور تازه و با root بزنید. نصب تازه سرویس را با کاربر `papital` اجرا می‌کند، پس `rclone` هم با همان کاربر کار می‌کند.

1. برنامه را با `install.sh` نصب کنید. سپس rclone را مثل گام ۲ پیکربندی کنید (`sudo -u papital -H rclone config`)، با **همان دو رمز crypt** (در گام ۴ و ۵ به جای `g`، `y` بزنید و رمز نگه‌داشته را وارد کنید). اگر رونوشتی از `rclone.conf` سرور پیشین دارید، به جای پیکربندی همان را در `/var/lib/papital/.config/rclone/rclone.conf` بگذارید، با مالک `papital` و دسترسی `600`.
2. آخرین رونوشت را بیاورید:
   ```bash
   N=$(sudo -u papital -H rclone lsf papital-crypt: --files-only --max-depth 1 --include "erp_daily_*.dump.gz" | sort | tail -1)
   N=${N%.dump.gz}; echo "$N"
   sudo -u papital -H rclone copy papital-crypt: /var/backups/erp --max-depth 1 --include "$N*"
   chmod 600 /var/backups/erp/erp_*; ls -lh /var/backups/erp
   ```
   باید دست‌کم چهار فایل با همان نام ببینید (dump، manifest، uploads و env). پشتیبان ماهانه یا سالانه را هم همین‌طور بیاورید، با `erp_monthly_` یا `erp_yearly_` به جای `erp_daily_`.

   اگر رونوشت‌های سرور در درایو پاک شده‌اند، از نسخهٔ دوم (گام ۵) بیاورید: در مرورگر یکی از پوشه‌های تاریخ‌دار `papital-erp-second-copy` را دانلود کنید و پرونده‌هایش را با همان نام‌های درهم در پوشه‌ای روی سرور بگذارید که `papital` بخواند، مثلاً `/var/lib/papital/second-copy`. در `rclone config` یک remote از نوع `crypt` با نام `second` بسازید که `remote` آن همان مسیر است و دو رمزش همان دو رمز crypt. سپس دستورهای بالا را با `second:` به جای `papital-crypt:` بزنید.
3. تنظیم‌های `.env` قدیمی را برگردانید، ولی خط `DATABASE_URL` سرور تازه را نگه دارید. `install.sh` برای پایگاه‌دادهٔ تازه رمز تازه‌ای ساخته است و با خط قدیمی، برنامه به آن وصل نمی‌شود. بقیه، از جمله `ERP_SECRETS_KEY` و `JWT_SECRET`، از فایل قدیمی می‌آیند:
   ```bash
   cd /opt/papital-erp
   test -f /root/env-install || cp -p .env /root/env-install
   test -s "/var/backups/erp/$N.env" && { grep -v '^DATABASE_URL=' "/var/backups/erp/$N.env"; grep '^DATABASE_URL=' /root/env-install; } > .env && echo "OK settings"
   ```
   اگر `OK settings` نیامد، ادامه ندهید.
4. اطلاعات و پیوست‌ها را برگردانید. اسکریپت پیش از جایگزینی، پایگاه‌دادهٔ بازیابی‌شده را با manifest پشتیبان می‌سنجد:
   ```bash
   systemctl stop papital-erp
   RESTORE_MODE=apply RESTORE_CONFIRM=yes bash scripts/restore.sh "/var/backups/erp/$N.dump.gz" papital_erp
   systemctl start papital-erp
   bash scripts/verify-startup.sh 3000 600
   ```
   در پایان کار، وقتی برنامه را دیدید و درست بود، دو رونوشت تنظیم‌ها را که کلید دارند پاک کنید: `rm -f /var/backups/erp/erp_*.env /root/env-install`
5. اگر گام ۴ برقرار بوده، کتابخانه تصاویر را برگردانید و نسخه‌های سبک را دوباره بسازید:
   ```bash
   cd /opt/papital-erp && SVC_USER="$(systemctl show -p User --value papital-erp)" && SVC_USER="${SVC_USER:-root}"
   sudo -u "$SVC_USER" -H bash scripts/restore-media.sh
   sudo -u "$SVC_USER" -H npm run media:rebuild-light -- --apply
   ```
   هر دو فرمان با کاربر سرویس اجرا می‌شوند، تا پرونده‌ها برای سرویس خواندنی بمانند؛ اسکریپت اگر با root برای نصبی با کاربر دیگر اجرا شود می‌ایستد و همین فرمان را می‌گوید. `scripts/restore-media.sh` (نسخهٔ ۱۱، O7) فقط پرونده‌هایی را که روی سرور نیستند از درایو می‌آورد، پس اجرای دوباره‌اش بی‌خطر است، و در پایان می‌سنجد همهٔ پرونده‌های درایو با همان اندازه رسیده‌اند. مثل ارسال، فقط remote رمزگذاری‌شده (crypt) را می‌پذیرد.

## تنظیم‌های اختیاری `.env`

| کلید | پیش‌فرض | کار |
|---|---|---|
| `OFFSITE_RETENTION_DAYS` | ۳۰ | روزهای نگه‌داری رونوشت در درایو |
| `BACKUP_OFFSITE_KINDS` | `daily` | گونه‌های پشتیبانی که به درایو می‌روند (`daily,pre-deployment`) |
| `BACKUP_MONTHLY_KEEP` | ۱۲ | شمار پشتیبان‌های ماهانه روی سرور |
| `BACKUP_MONTHLY_OFFSITE_DAYS` | ۴۰۰ | روزهای نگه‌داری پشتیبان ماهانه در درایو |
| `BACKUP_MONTHLY_REPORT` | `logs/backup-monthly.json` | گزارشی که پایش از پشتیبان ماهانه می‌خواند |
| `RCLONE_CONFIG` | پیکربندی کاربر | مسیر دیگر برای پیکربندی rclone |
| `MEDIA_RCLONE_REMOTE` | خالی (خاموش) | مقصد رونوشت کتابخانه تصاویر (گام ۴)؛ remote بی پوشه، پوشه `media-library` می‌گیرد |
| `MEDIA_OFFSITE_REPORT` | `logs/media-offsite.json` | گزارشی که صفحه سلامت از رونوشت کتابخانه می‌خواند |
| `MONITOR_DISK_PERCENT` | ۸۵ | آستانه پر شدن دیسک |
| `MONITOR_BACKUP_MAX_AGE_HOURS` | ۲۶ | بیشترین سن پشتیبان و رونوشت |
| `MONITOR_REPEAT_HOURS` | ۶ | فاصله یادآوری مشکلی که برطرف نشده |
| `MONITOR_SITE_URL` | خالی | نشانی بررسی سایت فروشگاه؛ خالی یعنی `http://127.0.0.1:3100/healthz` وقتی سایت نصب است، `off` یعنی خاموش. اگر درگاه یا میزبان سایت (`STOREFRONT_PORT` یا `STOREFRONT_HOST`) چیز دیگری است، نشانی را بنویسید. با `https://<دامنهٔ سایت>/healthz` خود nginx و گواهی امنیتی هم سنجیده می‌شوند (حتماً با https، چون تغییر مسیر دنبال نمی‌شود). در هشدار، «HTTP 000, curl 7» یعنی سایت بالا نیست، «curl 28» یعنی پاسخ در ده ثانیه نیامد و «curl 60» یعنی گواهی امنیتی مشکل دارد |
| `MONITOR_SITE_UNIT` | `/etc/systemd/system/papital-storefront.service` | فایل سرویس سایت که بودنش یعنی سایت روی این سرور نصب است |

ساعت پشتیبان شبانه در `.env` نیست: `sudo BACKUP_HOUR=2 BACKUP_MINUTE=30 bash scripts/install-ops-cron.sh root` آن را می‌نویسد (اگر سرویس کاربر خودش را داشته باشد، کارها با همان کاربر نوشته می‌شوند). ساعت رونوشت کتابخانه هم همین‌طور: `MEDIA_OFFSITE_HOUR` و `MEDIA_OFFSITE_MINUTE` (پیش‌فرض ۱:۰۰). ساعت پشتیبان ماهانه: `BACKUP_MONTHLY_HOUR` و `BACKUP_MONTHLY_MINUTE` (پیش‌فرض ۵:۳۰).
