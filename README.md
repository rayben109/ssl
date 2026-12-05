# SSL Generator & Checker

A free, self-hostable web app for issuing **browser-trusted SSL certificates from Let's Encrypt** using DNS verification, an **SSL checker** that inspects any public website's certificate, and an **automated monitoring engine** that emails you before certificates expire.

Built with Next.js 16, React 19, Tailwind CSS 4, [`acme-client`](https://github.com/publishlab/node-acme-client), PostgreSQL ([Drizzle ORM](https://orm.drizzle.team)) and [Nodemailer](https://nodemailer.com).

## Features

**Generator**
- Single-domain or **wildcard** (`*.example.com`) certificates via the ACME DNS-01 challenge
- Built-in DNS propagation check before asking Let's Encrypt to validate
- **Staging mode** for testing without hitting Let's Encrypt rate limits
- Copy & paste output for cPanel / Plesk / Hostinger / Cloudflare, or download the files one by one or as a **ZIP**
- `fullchain.crt` for Nginx, Caddy, HAProxy and similar servers
- **Resumes a pending order** after a page refresh (handy while DNS propagates)
- One-click **renewal reminder** (`.ics` calendar event 30 days before expiry)

**Checker**
- Status, security grade, issuer, validity window, days remaining
- TLS version, key type/size, signature algorithm, hostname match, SAN list
- Warnings for expiring certs, outdated TLS, weak keys and name mismatches
- Shareable results: `/ssl-generator?check=example.com#checker`

**Monitoring** (optional; needs PostgreSQL and SMTP)
- Checks registered domains at least once every 24 hours via Vercel Cron, system cron or a CLI
- Stores issuer, SHA-256 fingerprint, validity dates, days remaining, last check, next check and errors
- Emails each recipient at 30, 14, 7, 3 and 1 days before expiry, and on expiry (configurable). Each threshold fires once per certificate; a renewed certificate starts a new cycle
- Branded HTML and plain-text emails, delivery tracking (pending, sending, sent, failed) and retries with backoff
- Safe under overlapping runs: database leases and unique constraints prevent duplicate checks and duplicate emails
- Structured JSON logs, a persistent run history and a `/api/health` endpoint

**Ready to deploy**
- Rebrand with environment variables, no code changes
- Per-IP rate limiting on all API routes
- SSRF protection: the checker refuses domains that resolve to private or reserved IPs
- Security headers, and `no-store` on API responses (they contain private keys)
- Dockerfile with a small standalone production image

## Quick start

Requires **Node.js 20.9+** (22 LTS recommended).

```bash
git clone https://github.com/rayben109/ssl.git
cd ssl
npm install
cp .env.example .env.local   # optional: rebrand / tune limits
npm run dev
```

Open http://localhost:3000.

> Tip: turn on **Staging / Test mode** while you try things out. Staging certificates aren't trusted by browsers, but Let's Encrypt's production rate limits won't apply.

### Scripts

| Command | What it does |
| --- | --- |
| `npm run dev` | Start the dev server on port 3000 |
| `npm run build` | Production build |
| `npm start` | Run the production build |
| `npm run typecheck` | Type-check the project |
| `npm test` | Run the automated tests (no database or SMTP needed) |
| `npm run db:migrate` | Apply database migrations to `DATABASE_URL` |
| `npm run db:generate` | Generate a new migration after editing `lib/db/schema.ts` |
| `npm run monitor -- <command>` | Monitoring CLI (see [Monitoring](#certificate-monitoring)) |

## Configuration

All settings are optional. See [`.env.example`](.env.example) for the full list.

| Variable | Default | Purpose |
| --- | --- | --- |
| `NEXT_PUBLIC_SITE_NAME` | `Codeeit SSL` | Name in the navbar and page title |
| `NEXT_PUBLIC_COMPANY_NAME` | `Codeeit Technologies` | Footer, legal pages, metadata |
| `NEXT_PUBLIC_SITE_URL` | `https://codeeit.co.tz` | Canonical URL for metadata and links in emails. `NEXT_PUBLIC_APP_URL` is accepted as an alias |
| `NEXT_PUBLIC_LOGO_PATH` | `/images/codeeit-logo.png` | Logo and favicon |
| `NEXT_PUBLIC_SUPPORT_EMAIL` | `support@codeeit.co.tz` | Contact links |
| `NEXT_PUBLIC_WHATSAPP_NUMBER` | `255672232334` | WhatsApp button (leave empty to hide it) |
| `NEXT_PUBLIC_ENABLE_VERCEL_ANALYTICS` | `false` | Enable Vercel Web Analytics |
| `RATE_LIMIT_ORDERS_PER_HOUR` | `10` | New certificate orders per IP per hour |
| `RATE_LIMIT_GENERATE_PER_MIN` | `5` | Issue attempts per IP per minute |
| `RATE_LIMIT_VERIFY_PER_MIN` | `30` | DNS checks per IP per minute |
| `RATE_LIMIT_CHECKER_PER_MIN` | `20` | SSL checks per IP per minute |

`NEXT_PUBLIC_*` values are baked in at build time, so rebuild after you change them. To use your own logo, drop it in `public/` and point `NEXT_PUBLIC_LOGO_PATH` at it.

Monitoring settings are listed in [Certificate monitoring](#certificate-monitoring) below.

## Certificate monitoring

The generator and checker work without any of this. Monitoring is an optional backend feature: there is no dashboard or user login yet, so you manage domains through an authenticated API or the CLI.

### Architecture

```
 Vercel Cron / system cron / CLI
            │  GET|POST /api/cron/monitor  (Bearer CRON_SECRET)
            ▼
     runMonitoring()  ── creates a monitoring_runs row (run id in every log line)
            │
   1. claim due domains in batches      UPDATE … WHERE id IN (SELECT … FOR UPDATE SKIP LOCKED)
   2. inspect each certificate          lib/ssl/inspect.ts (shared with the public checker)
   3. save result + check history       only while this run still holds the lease
   4. queue threshold notifications     INSERT … ON CONFLICT DO NOTHING
   5. deliver email via SMTP            claim → sending → sent | failed (+ retry time)
   6. prune old history, close the run
```

- **One certificate inspector.** The public checker and the monitor share `lib/ssl/inspect.ts`. It resolves DNS once and refuses the domain if *any* address is private or reserved (loopback, RFC 1918, link-local and cloud metadata, CGNAT, ULA, ...). It then connects to that vetted IP with SNI, so a DNS-rebinding answer can't redirect the connection. One deadline covers DNS, connect and handshake.
- **Errors are not verdicts.** If DNS, the connection or the handshake fails, the domain's status becomes `error` and the last known certificate data is kept. It is never marked `expired`, and no expiry email is sent. Failed checks retry after `MONITOR_ERROR_RETRY_MINUTES`.
- **Bounded work.** Each run claims at most `MONITOR_BATCH_SIZE` domains at a time and checks `MONITOR_CONCURRENCY` of them in parallel. It stops claiming new work when the remaining time budget (`MONITOR_TIME_BUDGET_MS`) can't fit another batch. Whatever is left stays due for the next run.
- **No duplicates under concurrency.**
  - Domains and notifications are claimed with `FOR UPDATE SKIP LOCKED` and leased to one run.
  - Results are written only while that lease is still held.
  - A unique key on *(domain, certificate fingerprint, threshold, recipient)* makes each email impossible to queue twice.
- **Thresholds.**
  - When a check finds the certificate inside a window, the tightest window is notified. Example: 10 days left notifies the 14-day threshold, and the 30-day email is skipped rather than sent late.
  - `0` means "expired".
  - A new fingerprint means a new certificate, so the cycle starts again.

### Database setup

You need **PostgreSQL 15 or newer** (the schema uses `UNIQUE NULLS NOT DISTINCT`). Neon, Supabase, Vercel Postgres, RDS and a self-hosted server all work.

```bash
# 1. Point at your database (pooled URLs from Neon/Supabase are fine)
echo 'DATABASE_URL=postgres://user:password@host:5432/dbname?sslmode=require' >> .env.local

# 2. Create the tables
npm run db:migrate
```

Migrations are plain SQL files in [`drizzle/`](drizzle). Review them before applying them to production, and take a backup first. They are **not** applied automatically on deploy.

Tables:

| Table | Purpose |
| --- | --- |
| `monitored_domains` | One row per monitored host and port: UUID id, `owner_id` (for future user accounts), status, issuer, fingerprint, validity dates, days remaining, last checked / last success / next check, errors, notification preferences, lease |
| `domain_recipients` | Notification email addresses per domain |
| `check_results` | Every check result (pruned after `MONITOR_HISTORY_RETENTION_DAYS`) |
| `monitoring_runs` | One row per run: trigger, timing, counts, errors |
| `notifications` | One row per (certificate, threshold, recipient), with delivery status, attempts, next retry, provider message id and last error |
| `notification_attempts` | Every SMTP attempt, with its outcome and the server's response |

No private keys are stored, only public certificate metadata.

### SMTP configuration

| Variable | Example | Notes |
| --- | --- | --- |
| `SMTP_HOST` | `smtp.postmarkapp.com` | Required to send |
| `SMTP_PORT` | `587` | `465` = implicit TLS, `587`/`25` = STARTTLS |
| `SMTP_SECURE` | `false` | Defaults to `true` only for port 465 |
| `SMTP_USER` / `SMTP_PASSWORD` | | Omit if your relay doesn't use auth |
| `SMTP_FROM_NAME` | `Codeeit SSL Monitor` | |
| `SMTP_FROM_EMAIL` | `alerts@yourdomain.com` | Required (or `SMTP_FROM`). Use a domain with SPF/DKIM set up for your provider |
| `SMTP_FROM` | `Codeeit SSL <alerts@yourdomain.com>` | Alternative to the two above: a bare address or `Name <address>`. `SMTP_FROM_EMAIL`/`SMTP_FROM_NAME` win if also set |
| `SMTP_REQUIRE_TLS` | `true` | On non-465 ports, refuse to send unless STARTTLS succeeds. Set `false` only for a trusted relay on a private network |

Check your settings, then send a real test message:

```bash
npm run monitor -- health                 # includes a live SMTP login check
npm run monitor -- test-email you@example.com
```

`test-email` reports success only if the SMTP server **accepted** the message, and prints the server's reply. Acceptance means your provider took the message; whether it reaches the inbox also depends on SPF/DKIM/DMARC and spam filtering.

**Delivery semantics**
- A message counts as `sent` only when the SMTP server accepts it for that recipient.
- A 5xx rejection of the message or recipient is permanent: the notification is marked `failed` and not retried.
- Connection, TLS and authentication errors are retried, because they succeed once the infrastructure or config is fixed. The delay starts at `NOTIFY_RETRY_BASE_MINUTES` and doubles each time (capped at 24 h), up to `NOTIFY_MAX_ATTEMPTS`.
- With no SMTP configured, notifications stay `pending` and are sent once SMTP is added.

### Scheduled job configuration

**Vercel:** [`vercel.json`](vercel.json) registers a [Vercel Cron Job](https://vercel.com/docs/cron-jobs) that calls `GET /api/cron/monitor` daily at 06:00 UTC.

1. Set `CRON_SECRET` in the project's environment variables (at least 16 random characters). Vercel automatically sends it as `Authorization: Bearer <CRON_SECRET>`. If it's unset, the endpoint refuses every request.
2. Hobby plans run cron jobs once a day, at some point within the scheduled hour. Pro plans can run them more often. Running hourly (`0 * * * *`) is cheap, because each run only checks domains that are due. It also makes email retries and error re-checks happen sooner.
3. The function's `maxDuration` is 60 s, and `MONITOR_TIME_BUDGET_MS` (default 45 s) keeps each run inside it. With the defaults, one run typically gets through 100+ responsive domains (each takes well under a second). Unreachable hosts can use up to `MONITOR_CHECK_TIMEOUT_MS` each. Anything left over is picked up by the next run, so schedule more often if you monitor more.

**Docker / any server:** call the endpoint from system cron, or use the CLI:

```cron
# crontab -e — every hour
0 * * * * curl -fsS -H "Authorization: Bearer $CRON_SECRET" https://ssl.example.com/api/cron/monitor > /dev/null
# or, from a checkout of this repo with .env.local present
0 * * * * cd /opt/ssl && npm run -s monitor -- run >> /var/log/ssl-monitor.log 2>&1
```

Overlapping runs are safe. Each one only processes domains and emails it has leased.

### Required secrets

| Secret | Used by | Notes |
| --- | --- | --- |
| `DATABASE_URL` | Everything in monitoring | Contains credentials, so never commit it |
| `CRON_SECRET` | `/api/cron/monitor` | ≥ 16 chars. Generate with `openssl rand -hex 32` |
| `MONITOR_ADMIN_TOKEN` | `/api/monitor/domains*`, `/api/health?detailed=1`, admin sign-in if `ADMIN_PASSWORD` is unset | ≥ 16 chars. Use a different value from `CRON_SECRET` |
| `ADMIN_PASSWORD` | Admin dashboard sign-in (optional) | ≥ 12 chars. Changing it signs out every session |
| `SMTP_PASSWORD` | Email delivery | |

Secrets are compared in constant time and never logged. Log fields with names like password, secret, token or authorization are redacted, as are database URLs and PEM private keys. Recipient addresses are masked in logs (`o***@example.com`).

### Customer accounts

Anyone can sign up at `/login` and monitor their own domains from `/dashboard`. The certificate generator and
checker stay public and need no account.

- **Sign-in is by emailed one-time link** (no passwords). The first link for an address creates the account.
  Links expire after 15 minutes, work once, and only their SHA-256 hash is stored. Opening the link shows a
  "Sign in" button rather than signing in straight away, because email security scanners open links
  automatically. Up to 5 links per address per hour, and 10 requests per IP per 15 minutes.
- **Sessions** are stored server-side (hashed) for 30 days in an `HttpOnly`, `SameSite=Lax` cookie, so an admin
  can end them by disabling the user.
- **Free plan:** `FREE_DOMAIN_LIMIT` domains per user (default 5; an admin can override it per user), up to 5
  alert emails per domain, checks at most hourly, and "Check now" at most once a minute per domain. Alerts go to
  the account email unless the user lists other addresses.
- Users only ever see and change their own domains; another user's domain is a 404. Deleting an account deletes
  its domains and their history.
- Sign-in emails need SMTP. In development without SMTP, the link is printed to the server console instead.

### Admin dashboard

Open `/admin` (for example `https://ssl.example.com/admin`) and sign in with the admin password:
`ADMIN_PASSWORD` if set, otherwise `MONITOR_ADMIN_TOKEN`. With neither configured, sign-in is disabled.

- **Overview:** platform analytics: total and new users (vs the previous 30 days), daily, weekly and monthly
  active users, activation (users monitoring at least one domain), domains monitored, certificates issued and
  SSL checks (with the share by signed-in users), expiry alerts, 30-day daily charts and monthly active users
  for the last six months. "Active" means the user signed in or used the site while signed in, counted per UTC day.
- **Users:** every account with join date, last activity, domains used and certificates issued. Set a per-user
  domain limit, or disable a user (this signs them out and blocks sign-in).
- **Domains:** every monitored domain (customer-owned and platform) sorted by urgency, with its owner, system
  status (database, SMTP, scheduler) and the latest runs. Add a platform domain, run all due checks, or send a
  test email.
- **Domain page:** full certificate details, the last error, alert recipients and stages, check interval,
  pause/resume, check now, remove, plus the domain's alert and check history.
- **Activity:** recent monitoring runs and alert emails.

Usage analytics store only the event type, domain, time and (if signed in) the user: never certificates, keys or
IP addresses.

The admin session is a signed, `HttpOnly`, `SameSite=Strict` cookie scoped to `/admin`, valid for 12 hours. Every
page and server action checks it on the server. Failed sign-ins are throttled per client (5 per 15 minutes, per
instance). Anyone with the admin password is the admin, so use a long random value.

### Managing monitored domains

**CLI** (reads `.env.local`):

```bash
npm run monitor -- add example.com --email ops@example.com --email cto@example.com
npm run monitor -- add api.example.com --port 8443 --email ops@example.com --thresholds 30,7,1,expired
npm run monitor -- list
npm run monitor -- recipients <domain-id> --email ops@example.com   # replaces the recipient list
npm run monitor -- check-now <domain-id>
npm run monitor -- remove <domain-id>
```

Unknown options are rejected (e.g. `--recipients` instead of `--email`), so a typo can't silently leave a domain without alerts.

**HTTP API** (`Authorization: Bearer $MONITOR_ADMIN_TOKEN`):

```bash
# add
curl -X POST https://ssl.example.com/api/monitor/domains \
  -H "Authorization: Bearer $MONITOR_ADMIN_TOKEN" -H "Content-Type: application/json" \
  -d '{"hostname":"example.com","recipients":["ops@example.com"],"notifyThresholds":[30,14,7,3,1,0]}'

# list (optionally ?ownerId=...), get, update, delete
curl -H "Authorization: Bearer $MONITOR_ADMIN_TOKEN" https://ssl.example.com/api/monitor/domains
curl -X PATCH .../api/monitor/domains/<id> -H ... -d '{"recipients":["new@example.com"],"notifyEnabled":true,"checkNow":true}'
curl -X DELETE .../api/monitor/domains/<id> -H ...
```

Fields:
- `hostname` (required)
- `port` (default 443)
- `recipients` (up to 10)
- `notifyEnabled`
- `notifyThresholds`: days; `0` = expired; `null` uses `NOTIFY_THRESHOLDS`
- `checkIntervalMinutes`: default 1440; minimum 5
- `enabled`
- `label`
- `ownerId`: reserved for user accounts in a later milestone

### Running a monitoring pass manually

```bash
# via HTTP (same secret as the scheduler)
curl -X POST -H "Authorization: Bearer $CRON_SECRET" https://ssl.example.com/api/cron/monitor
# or locally
npm run monitor -- run
```

Both return a JSON summary: run id, domains checked/succeeded/failed, notifications queued/sent/failed/retry-scheduled, and whether the time budget ran out. A run only checks domains that are **due**. Use `check-now` (or `PATCH {"checkNow": true}`) to force one.

### Health endpoint

`GET /api/health` reports on the database (configured, reachable, migrated), SMTP (configured) and the scheduler (secret set, time of last run, whether it's stale, i.e. older than 26 h).

| Status | HTTP code | Meaning |
| --- | --- | --- |
| `ok` | 200 | Everything is ready |
| `degraded` | 200 | Something needs attention, e.g. no SMTP or no recent run |
| `unavailable` | 503 | No database, or schema not migrated |

Add `?detailed=1` with the admin token to get the last run, counts by status, and a live SMTP login check. Point an uptime monitor at it.

### Monitoring settings

| Variable | Default | Purpose |
| --- | --- | --- |
| `NOTIFY_THRESHOLDS` | `30,14,7,3,1,0` | Days before expiry to email; `0`/`expired` = on expiry |
| `NOTIFY_MAX_ATTEMPTS` | `5` | Delivery attempts per email |
| `NOTIFY_RETRY_BASE_MINUTES` | `15` | First retry delay (doubles each attempt, max 24 h) |
| `NOTIFY_BATCH_SIZE` | `50` | Emails claimed per batch |
| `MONITOR_BATCH_SIZE` | `25` | Domains claimed per batch |
| `MONITOR_CONCURRENCY` | `5` | Parallel TLS checks |
| `MONITOR_TIME_BUDGET_MS` | `45000` | Stop claiming new work after this long |
| `MONITOR_CHECK_TIMEOUT_MS` | `10000` | Deadline per check (DNS + connect + handshake) |
| `MONITOR_LEASE_MS` | `300000` | How long a claimed domain/email is reserved for a run |
| `MONITOR_DEFAULT_INTERVAL_MINUTES` | `1440` | Check interval for newly added domains (unless set per domain) |
| `MONITOR_ERROR_RETRY_MINUTES` | `60` | Re-check sooner after a failed check |
| `MONITOR_HISTORY_RETENTION_DAYS` | `90` | Prune `check_results` older than this |
| `MONITOR_LOG_LEVEL` | `info` | `debug` for more output |

### Troubleshooting

| Symptom | Check |
| --- | --- |
| `/api/health` says `unavailable` | `DATABASE_URL` is set and reachable, and `npm run db:migrate` has been run |
| Cron returns 503 | `CRON_SECRET` is unset or shorter than 16 characters |
| Cron returns 401 | The `Authorization: Bearer` value doesn't match `CRON_SECRET` exactly |
| Health shows `scheduler.stale: true` | No run in 26 h: is the cron job deployed (Vercel → Settings → Cron Jobs) and the secret set? |
| Domain stuck in `error` | Look at `lastErrorCode`: `DNS_FAILURE`, `TIMEOUT`, `CONNECTION_FAILED`, `TLS_ERROR`, `BLOCKED_ADDRESS` (resolves to a private IP, which is refused by design) |
| Emails `failed` with `ETLS` | The server doesn't offer STARTTLS. Use port 465 with `SMTP_SECURE=true`, or (trusted relay only) `SMTP_REQUIRE_TLS=false` |
| Emails `failed` with `EAUTH` | Wrong `SMTP_USER`/`SMTP_PASSWORD`. These are retried automatically once fixed |
| Emails `failed`, no retry, 5xx in `last_error` | The provider rejected the recipient or the message: fix the address or the sender domain |
| No email although a domain is `expiring` | Does the domain have recipients and `notifyEnabled`? Has the current threshold already been sent for this certificate (`notifications` table)? |
| Time budget exhausted every run | Schedule runs more often, or raise `MONITOR_CONCURRENCY` |

Every log line is JSON with an `event` (`run.started`, `check.success`, `check.error`, `notification.sent`, `notification.failed`, ...) and the `runId`, so you can filter one run end to end.

## Deployment

### Vercel

Import the repository in Vercel and add any environment variables you need. The API routes already use the Node.js runtime with a 60-second limit, which certificate issuance needs.

To enable monitoring:
1. Create a Postgres database (for example Neon from the Vercel Marketplace) so that `DATABASE_URL` is set.
2. Add `CRON_SECRET`, `MONITOR_ADMIN_TOKEN` and the `SMTP_*` variables.
3. From your machine, run `DATABASE_URL=<production url> npm run db:migrate`.
4. Deploy. The cron job in `vercel.json` registers itself on production deployments.
5. Check `GET /api/health?detailed=1` and run `npm run monitor -- test-email you@example.com`.

### Docker

```bash
docker build -t ssl-generator .
docker run -p 3000:3000 --env-file .env.local ssl-generator
```

`NEXT_PUBLIC_*` variables are read at **build** time. To rebrand a Docker image, put them in `.env.local` (or `.env.production`) before you run `docker build`.

For monitoring, pass `DATABASE_URL`, `CRON_SECRET`, `MONITOR_ADMIN_TOKEN` and the `SMTP_*` variables at runtime. Then:
- Run migrations from a checkout of the repo: `DATABASE_URL=... npm run db:migrate`.
- Schedule the cron `curl` shown above.

### Any Node.js host

```bash
npm ci
npm run build
npm start          # serves on port 3000; set PORT to change it
```

Put a reverse proxy (Nginx, Caddy) with HTTPS in front of it. The rate limiter reads the client IP from `X-Forwarded-For`, so make sure your proxy sets that header.

## How it works

1. **`POST /api/ssl/create-order`** creates a throwaway Let's Encrypt account and an order, and returns the `_acme-challenge` TXT records to add.
2. **`POST /api/ssl/verify`** checks those TXT records through public resolvers (1.1.1.1 and 8.8.8.8).
3. **`POST /api/ssl/generate`** asks Let's Encrypt to validate the challenges, finalizes the order with a fresh RSA key and CSR, and returns the certificate chain.
4. **`POST /api/ssl/checker`** opens a TLS connection to the domain and reports on the certificate.

The certificate generator is **stateless** and stores nothing. The ACME account key and order URL go back to the browser, which keeps them in `localStorage` until the certificate is issued. The certificate's private key is created on the server, sent to the browser once, and never stored or logged. If you need the private key to never leave the user's machine, generate a CSR locally instead.

## Project structure

```
app/
  api/ssl/          Generator + checker API routes
  api/cron/monitor  Scheduled / manual monitoring run
  api/monitor/      Admin API for monitored domains
  api/health        Infrastructure readiness
  ssl-generator/    Main page
components/ssl/     Page sections (generator, checker, guides, ...)
lib/
  ssl/              Certificate inspection + SSRF address policy (shared)
  monitoring/       Run orchestration, thresholds, notifications, registry, logging
  email/            SMTP mailer + email templates
  db/               Drizzle schema + client
drizzle/            SQL migrations
scripts/            CLI (monitor, migrate)
tests/              Vitest suite (PGlite, local TLS + SMTP fixtures)
```

## Tests

```bash
npm test
```

The suite needs no external services. It covers:
- Certificate inspection against real TLS servers on `127.0.0.1`, using certificates generated by a test CA at runtime
- SSRF and DNS-rebinding protection
- Thresholds, duplicate prevention, renewal detection, error handling, batching and leases
- Concurrent runs
- SMTP success, rejection and retries against a local mock SMTP server
- Endpoint authorization

Database tests run on [PGlite](https://pglite.dev) (Postgres compiled to WebAssembly). To run them against real PostgreSQL, set `TEST_DATABASE_URL` to a superuser URL on a **disposable** server. Each test file creates and then drops its own database.

```bash
TEST_DATABASE_URL=postgres://postgres@127.0.0.1:54329/postgres npm test
```

## Notes and limits

- Let's Encrypt has [rate limits](https://letsencrypt.org/docs/rate-limits/). For example, there's a cap on duplicate certificates per week. Test with staging mode first.
- The in-memory rate limiter is per process. On serverless platforms, or with several instances, use a shared store such as Redis for strict limits.
- Certificates last 90 days. Use the renewal reminder or monitoring, or move to an automated client (certbot, acme.sh, Caddy) for servers you control.
- Monitoring has no user accounts or dashboard yet. The admin token gives full access to the registry.
- Email delivery is at-least-once if a run crashes *after* the SMTP server accepted a message but *before* the result was saved. That notification is retried once its lease expires.
