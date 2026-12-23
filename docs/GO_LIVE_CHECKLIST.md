# Papital ERP — Go-Live Checklist (Production Deployment)

> **Scope:** Clean production install on an Ubuntu/Debian VPS using the built-in installer tooling.
> **Execution order is mandatory.** Do not proceed to the next phase until every box in the current phase is checked.
> All commands are run from `/opt/papital-erp` unless stated otherwise.

---

## Phase 0 — Quality Gates on the Development Machine (before shipping)

| # | Check | Command | Pass criteria |
|---|-------|---------|---------------|
| 0.1 | Type check / lint | `npm run lint` | `tsc --noEmit` exits 0 — **zero errors** |
| 0.2 | Full test suite (15 critical scenarios) | `npm run test` | All suites pass (unit, database, workflow, concurrency, integration, security, api, regression) |
| 0.3 | Production build | `npm run build` | Build completes; `dist/server.cjs` + `dist/index.html` exist |
| 0.4 | Version sync (3 locations) | `npm run check:version` | `package.json` `version` == head entry of the active changelog (`src/data/changelogs/12.ts`) == the `README.md` header. `/health` reads `package.json` at runtime. |
| 0.5 | Source archive (if shipping by zip) | `.\package-source.ps1` (Windows) | `papital-erp-source-v<VER>.zip` produced — never commit this zip |
| 0.6 | Push to GitHub | `git push -u origin <branch>`, then a draft pull request | `git status` clean afterwards; never push to `master` directly: merging is the product owner's step |

> Gate rule: if any of 0.1–0.3 fails, **STOP**. Fix, re-run, then ship.

---

## Phase 1 — Server Provisioning (VPS)

| # | Check | How to verify |
|---|-------|---------------|
| 1.1 | Ubuntu 22.04/24.04 LTS or Debian 12 | `lsb_release -a` |
| 1.2 | Minimum resources: 2 vCPU / 4 GB RAM / 40 GB SSD; with less RAM add a 2 GB swap file (the update's build needs about 1.5 GB, and `update.sh` refuses below 2048 MB of free RAM and swap together: README «Out-of-Memory») | `nproc && free -h && df -h /` |
| 1.3 | Non-root deploy user with sudo | `sudo whoami` returns `root` |
| 1.4 | Firewall: only 22, 80, 443 open. **Port 3000 must NOT be reachable from the internet** (app is exposed via Nginx only) | `ufw status` (or provider firewall panel) |
| 1.5 | DNS A record → server public IP, **DNS-only (no CDN proxy)** so Let's Encrypt can issue certificates | `dig +short erp.yourdomain.ir` |
| 1.6 | Server clock synced (NTP) — business documents depend on it | `timedatectl` shows `System clock synchronized: yes` |

---

## Phase 2 — Installation (`install.sh`)

Two supported source modes:
- **Zip mode:** upload the source zip, extract, run installer from the extracted directory.
- **Git mode:** installer clones the repo into `/opt/papital-erp`.

```bash
# Zip mode
unzip papital-erp-source-v*.zip -d /opt/papital-erp
cd /opt/papital-erp && sudo bash install.sh

# Git mode
sudo REPO_URL=https://github.com/jafarmrt/papital-erp.git bash install.sh   # public repository: no token in the address
```

The installer performs: system deps (Node 24, PostgreSQL 16) → source → DB + `.env` generation (`chmod 600`, or `640` for the group of the service user) → `npm ci` → `npm run build` → systemd unit (`papital-erp`, Restart=always) → readiness probe (`/health/ready`: the database answers and the startup migrations finished; up to 5 minutes). Since v10.2.24 a token in `REPO_URL` is removed from `.git/config`, and a reinstall without `.env` gives the existing `papital` database role the new password. Since v10.2.28 that reinstall stops when the database already holds tables: put the old `.env` back (its `ERP_SECRETS_KEY` reads the stored third-party passwords), or run with `INSTALL_REUSE_DB=1` to keep the data with new keys and enter those passwords again. Since v11.4 the service runs as its own system user `papital` (`SERVICE_USER`; `SERVICE_USER=root` keeps the earlier layout): it owns only the folders the app writes (logs, uploads, media library, backups) and reads `.env` (`chmod 640`) through its group, the code stays with the installing user, and the unit is hardened (`NoNewPrivileges`, `ProtectSystem=full`, `PrivateTmp`, `UMask=0027`). A server installed earlier keeps running as root.

**Post-install verification — do each one explicitly:**

| # | Check | Command / expected result |
|---|-------|---------------------------|
| 2.1 | `.env` exists and is locked down | `stat -c '%a %n' .env` → `600 .env` |
| 2.2 | `NODE_ENV=production` | `grep '^NODE_ENV' .env` |
| 2.3 | **Retired seed flag removed** | `grep '^ALLOW_SEED_IN_PRODUCTION' .env` → no output (retired in v9.0.134: the boot seed only inserts missing base data and creates no role) |
| 2.4 | **Danger flags absent** | `grep -E '^ERP_ALLOW_TEST_CLEANUP=1|^ENABLE_TEST_ENDPOINTS=true' .env` → no output |
| 2.5 | `JWT_SECRET` >= 32 chars | `grep -c '^JWT_SECRET=.\{32,\}' .env` → `1` |
| 2.6 | Env audit | `node --env-file=.env -e "process.exitCode = require('child_process').spawnSync('bash', ['scripts/audit-env.sh'], { stdio: 'inherit' }).status"` (`.env` read literally, as the service reads it, never run as shell code) → no `❌` line. On a server that never added `ERP_WEBHOOK_SECRET_TOKEN` the only `❌` line is `❌ MISSING: ERP_WEBHOOK_SECRET_TOKEN` (`Total errors: 1`): that is expected; do not add the token |
| 2.7 | Service active and enabled | `systemctl is-active papital-erp && systemctl is-enabled papital-erp` → `active` / `enabled` |
| 2.8 | Lifecycle probes | `curl -fsS localhost:3000/health/live` → `{"status":"alive"}` • `/health/ready` → `{"status":"ready"}` • `/health/startup` |
| 2.9 | Migrations applied (atomic migrator — NEVER `db:push`) | `journalctl -u papital-erp -n 50 \| grep Migrator` shows success; `logs` free of errors |
| 2.10 | Installer log kept | `install-*.log` archived off the server |

> If the health probe fails: `journalctl -u papital-erp -n 100` — most common causes are `DATABASE_URL` connectivity or a failed migration (atomic → fully rolled back; check `migrations_log`).

---

## Phase 3 — Initial Setup Wizard & Secret Rotation

| # | Action | Detail |
|---|--------|--------|
| 3.1 | Read setup token | `grep '^ERP_SETUP_TOKEN' .env` |
| 3.2 | Run wizard over **HTTPS** | `https://erp.yourdomain.ir/setup`, type `ERP_SETUP_TOKEN` into the form (never in the address) → create chief-admin account + company settings. **Complete this before exposing the app to users.** |
| 3.3 | **Rotate the setup token immediately after setup** | `sudo sed -i "s/^ERP_SETUP_TOKEN=.*/ERP_SETUP_TOKEN=$(openssl rand -hex 24)/" .env` (the new token is written to `.env`, never printed) → `sudo systemctl restart papital-erp` |
| 3.4 | Login test through the public domain | Browser: HTTPS login succeeds; cookie `auth_token` present, `Secure` + `HttpOnly` flags set (DevTools → Application → Cookies) |

---

## Phase 4 — Domain & HTTPS (`setup-domain.sh`)

```bash
sudo DOMAIN=erp.yourdomain.ir EMAIL=admin@yourdomain.ir bash setup-domain.sh
```

The script installs Nginx + Certbot, configures reverse proxy → localhost:3000, issues the Let's Encrypt certificate, enables HTTP→HTTPS redirect, and updates `ALLOWED_ORIGINS` in `.env` (service restart included). Since v10.2.24 it also writes `ERP_LISTEN_HOST=127.0.0.1` (when `.env` has no value), so port 3000 answers on the server only and the app is opened through the domain; the Nginx default site is disabled only while it is the unchanged page of the nginx package.

| # | Check | Expected |
|---|-------|----------|
| 4.1 | `curl -I https://erp.yourdomain.ir/health/live` | `200`, valid TLS cert |
| 4.2 | `curl -I http://erp.yourdomain.ir/health/live` | `301` → HTTPS |
| 4.3 | `ALLOWED_ORIGINS` contains `https://erp.yourdomain.ir` | `grep '^ALLOWED_ORIGINS' .env` |
| 4.4 | Auto-renewal active | `systemctl list-timers \| grep certbot` |
| 4.5 | Certificate renewal dry-run | `sudo certbot renew --dry-run` → success |
| 4.6 | App port closed to the outside | `ss -ltn 'sport = :3000'` → `127.0.0.1:3000` only |

---

## Phase 5 — In-App Configuration (performed inside the app, as chief admin)

| # | Item | Notes |
|---|------|-------|
| 5.1 | System settings: display timezone (`display_timezone`), company profile | Settings → همه settingها must reflect the real business |
| 5.2 | Currencies in use | Do not hardcode currency anywhere — verify item/price/document currency fields |
| 5.3 | Warehouses / locations | Define real warehouse structure before any stock document |
| 5.4 | Chart of accounts seed & account mapping (customers/suppliers subsidiary accounts) | Accounting → chart of accounts; needed before voucher sync |
| 5.5 | Users & roles (least privilege) | Only operational accounts; no shared credentials |
| 5.6 | Workflows & SLA | Verify state machines render on the visual canvas |
| 5.7 | WooCommerce (if used) | Webhook URL must be the **public domain** `https://erp.yourdomain.ir/api/woocommerce/webhook/order` (never a preview URL). Verify secret + HMAC headers. |

---

## Phase 6 — Backup & Recovery (must be proven BEFORE go-live)

| # | Action | Command / expected |
|---|--------|--------------------|
| 6.1 | Daily backup and monitor cron installed | `install.sh` runs `scripts/install-ops-cron.sh`; on an older server run it once, only when `ls /etc/cron.d/papital-erp` finds no such file: `sudo BACKUP_HOUR=2 BACKUP_MINUTE=30 bash scripts/install-ops-cron.sh <service-user>` (the user from `systemctl show -p User --value papital-erp`; empty means `root`; the time is read only from these variables). It writes `/etc/cron.d/papital-erp`: `scripts/backup.sh` daily at 02:30 server time (`BACKUP_HOUR` / `BACKUP_MINUTE`) and `scripts/monitor.sh` every five minutes, logging to `logs/backup.log` and `logs/monitor.log`, and removes the older `/etc/cron.d/papital-erp-backup` (v10.0.3) |
| 6.2 | First manual backup succeeds | `./scripts/backup.sh` → `erp_daily_<ts>.dump.gz` + `.manifest` (rows and content hash of every table, every constraint; v8.0.85) + `_uploads.tar.gz` (attachments) in `/var/backups/erp`, integrity verified (gzip + `pg_restore --list`); `.last_daily_ok` records the time |
| 6.3 | Encrypted off-server copy | `docs/OFFSITE_BACKUP.md`: an rclone **crypt** remote over Google Drive and `BACKUP_RCLONE_REMOTE` in `.env`. Each daily backup and the `.env` (with `ERP_SECRETS_KEY`) are copied encrypted (`scripts/backup-offsite.sh`, v10.0.4); a failed copy exits 3 and the monitor alerts. Keep the crypt passwords off the server — **backups on the same disk are not a backup**. Then step 5 of that guide: a weekly second copy in the owner's own Google account, outside the reach of the server |
| 6.3a | Monthly backups | The cron file runs `scripts/backup-monthly.sh` at 05:30: the first good backup of each Jalali month stays 12 months in `/var/backups/erp/monthly` and 400 days on the encrypted remote; the first one of Farvardin is never deleted |
| 6.3b | Off-server recovery drill | `sudo bash scripts/restore-offsite-drill.sh --kept-passwords`, twice a year: the newest off-server copy is downloaded, opened with the crypt passwords kept off the server and restored into a temporary DB |
| 6.4 | **Recovery drill (mandatory)** | `sudo -v && ./scripts/restore.sh <latest-dump>.dump.gz` → restores into a temporary DB, prints `content identical to the backup manifest`, checks sequences and attachment files, drops the temp DB. Needs `sudo -u postgres` or `RESTORE_ADMIN_URL` (the app role cannot create databases; v8.0.86) |
| 6.4a | Nightly backup check | The same cron file runs `scripts/nightly-verify.sh` every day at 04:00 as root (`NIGHTLY_VERIFY_HOUR` / `NIGHTLY_VERIFY_MINUTE`): the daily dump `.last_daily_ok` names (at most 26 hours old) is restored into a drill copy after a free-space check, the financial health check and the business invariants run on it and are compared with the last healthy night, at low priority and within two hours; the result is `logs/nightly-verify.json` and the «بررسی شبانهٔ پشتیبان» card of the system health page (v10.2.16, O-04). On a server installed earlier, run `cd /opt/papital-erp && sudo BACKUP_HOUR=2 BACKUP_MINUTE=30 bash scripts/install-ops-cron.sh <service-user>` once (a time variable left out keeps the time the file already holds, else the default, and the command says which; the check must start at least 60 minutes after the backup; since v10.3.24 `scripts/monitor.sh` alerts on a failed, worse or 36-hour-old night, and `sudo bash scripts/nightly-verify.sh --accept-baseline` accepts a reviewed worse finding as the new normal, which also happens by itself after three nights of the same counts) |
| 6.5 | Drill result recorded | Log file/date + the drill's output kept with ops documentation |
| 6.6 | Upgrade rehearsal before each update | `sudo -v && ./update.sh --rehearse` (or `./scripts/upgrade-rehearsal.sh` with the new code): the new migrations run on a restored copy and the update stops before restarting when they fail or change ledger totals, stock, bank balances or financial health (v8.0.88) |

> Principle: "a backup exists" ≠ "the backup is restorable". Repeat the drill after every major schema change and monthly.

---

## Phase 7 — Automated Post-Deploy Verification

### 7.1 Full server readiness sweep

```bash
sudo bash scripts/go-live-verify.sh http://localhost:3000
```

Validates: env safety, systemd state, all three health probes, version match against `package.json`, DB reachability, latest migration record, Outbox/DLQ status, backup dir + cron presence, HTTPS reachability, metrics endpoint. Exits non-zero on any failure.

### 7.2 API smoke test

```bash
# ADMIN_TOKEN = value of the auth_token cookie from a logged-in admin session (DevTools → Application → Cookies);
# read -rsp takes it without showing it and keeps it out of the shell history; unset clears it afterwards
read -rsp 'auth_token: ' ADMIN_TOKEN; echo
BASE_URL=https://erp.yourdomain.ir ADMIN_TOKEN="$ADMIN_TOKEN" bash scripts/smoke-test.sh
unset ADMIN_TOKEN
```

Covers 8 steps: health/live, health/ready, `/api/stats`, vouchers list, items list, unsigned webhook rejection (401/403/503), login rate-limit (429), `/metrics`.

---

## Phase 8 — Manual Business-Logic E2E (on test data, via the public domain)

Run each scenario end-to-end and verify the accounting/inventory side effects:

| # | Scenario | Verify |
|---|----------|--------|
| 8.1 | Login / logout / session persistence | `/api/auth/me` returns user after reload |
| 8.2 | Create item + customer | Both visible in lists; category default unit auto-filled |
| 8.3 | Invoice: draft → final (sale) | Stock deducted (global `current_stock` **and** location `stocks`), stock movement log row created, WAC untouched on 'out' |
| 8.4 | Purchase receipt (in) | Stock added; **WAC recalculated** on in-event |
| 8.5 | Kardex (event sourcing) | Ledger rows match stock movements; three-way sync consistent |
| 8.6 | Accounting: auto voucher | Voucher auto-generated for the documents; debits == credits |
| 8.7 | Trial balance (4 levels) + journal book | All 4 coding levels load without search; drill-down to ledger works |
| 8.8 | Treasury transaction + Sayad cheque lifecycle | Transaction numbered atomically; cheque status transitions work |
| 8.9 | Workflow instance + approval | Transitions respect rule conditions; parallel approvals (`AND_ALL`/`OR_ANY`/`K_OF_N`) honor thresholds |
| 8.10 | Event pipeline | Outbox events dispatched; DLQ empty (or replay works); webhook delivery logged with `X-ERP-Signature-256` |
| 8.11 | Persian UI correctness | Jalali dates, `formatPersianPrice` formatting, dynamic currency labels |
| 8.12 | **Cleanup test data** | Delete test documents via normal app flows (soft-delete). `ERP_ALLOW_TEST_CLEANUP` must NEVER be set on production |

---

## Phase 9 — Operations, Monitoring & Update Discipline

| # | Item | Detail |
|---|------|--------|
| 9.1 | Log rotation & writable LOG_DIR | Winston daily rotation into `LOG_DIR`; `logs/` writable by service user |
| 9.2 | Metrics & monitoring | `scripts/monitor.sh` (cron, every 5 minutes; v10.0.6) alerts once on `/health/ready` failure, disk use ≥ 85 %, a daily backup or off-server copy older than 26 hours, unresolved dead-letter events or stuck outbox events (`/metrics` gauges `erp_*`, read with `METRICS_TOKEN`), a failed, worse or 36-hour-old nightly backup check (v10.3.24), a failed, 36-hour-old or missing monthly backup run, and once on recovery; its tokens and the SMTP password reach curl on its standard input, never its command line. Channel: a Bale or Telegram bot or e-mail (`ALERT_*` in `.env`, docs/OFFSITE_BACKUP.md) |
| 9.3 | Memory / pool limits | add `MemoryMax=2G` under `[Service]` in the systemd unit (leave the old commented memory line as it is) + `DB_POOL_MAX` in `.env` |
| 9.4 | Graceful shutdown verified | `sudo systemctl restart papital-erp` → journal shows `[Shutdown]` sequence, no data loss |
| 9.5 | Secret rotation calendar | `JWT_SECRET` every 3 months • `ERP_SETUP_TOKEN` once after setup • `DATABASE_URL` password every 6 months • `wc_webhook_secret` every 6 months (README: Secrets table). After each rotation run `bash scripts/smoke-test.sh` (7.2) |
| 9.6 | Known open tech debt acknowledged | the open rows of `TECH_DEBT.md` reviewed — none blocking go-live |
| 9.7 | On-call runbook familiarity | README "Runbook" section: OOM, failed migration, rollback, restore |

### Updating the application — two supported paths

**A) Git-based update (recommended):**
```bash
cd /opt/papital-erp && sudo ./update.sh --rehearse
# → free disk space check (stops with nothing changed when the side build would not fit)
#   → automatic pre-deployment backup (90-day retention) → git pull --ff-only
#   → npm ci + npm run build in the side folder .build-next (the running service is untouched)
#   → the new migrations rehearsed on a restored copy
#   → swap dist/ and node_modules/ in (previous ones kept as dist.prev/ and node_modules.prev/)
#   → service restart → health verification
sudo bash scripts/go-live-verify.sh http://localhost:3000   # → STATUS : READY
```

**B) Manual update (source zip, no git remote access):**
```bash
# Upload the new source zip, extract it, then:
sudo bash update.sh --rehearse --source /root/papital-erp-source-v<NEW>/
# or directly from the zip archive:
sudo bash update.sh --rehearse --zip /root/papital-erp-source-v<NEW>.zip
sudo bash scripts/go-live-verify.sh http://localhost:3000
# → backup → keep the current source in .previous-source/ → sync the new source
#   over /opt/papital-erp with --delete (files the new version dropped are removed;
#   .env, .git, logs, uploads, media library, backups, node_modules and dist are
#   neither copied nor deleted; the files to delete are listed first) → build in .build-next
#   → swap → restart → health check
# Rollback of a manual update: bash scripts/update-steps.sh restore-source /opt/papital-erp
# Only one update runs at a time (.update.lock). A re-run with no new source builds nothing
# (--rebuild forces it). An update killed during the swap leaves .update-swapping: the next
# run refuses and prints the one-line repair, after which the update is run again.
```

> **Invariants for every update path:** migrations run automatically at startup via the atomic migrator — `npm run db:push` is **banned**. `update.sh` always backs up first (`--no-backup` override exists but is discouraged).

> **One-off commands after upgrading from an old version (v10.1.44, OBS-PR-09):** if the financial health check shows «رمزها و گذرواژه‌های ذخیره‌شده» as a warning, run once on the server: `npm run secrets:encrypt -- --apply` (third-party secrets still in plain text) and `npm run users:lock-plain-passwords -- --apply` (passwords that are not bcrypt hashes; then give those users a temporary password). The check turns healthy once both have run.

---

## Sign-off

Go-live is approved only when **all boxes above are checked** and recorded (installer log, update log, drill log, smoke-test output).

| Role | Name | Date | Signature |
|------|------|------|-----------|
| Deployer | | | |
| Business owner | | | |