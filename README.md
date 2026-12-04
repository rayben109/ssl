# SSL Generator & Checker

A free, self-hostable web app for issuing **browser-trusted SSL certificates from Let's Encrypt** using DNS verification, plus an **SSL checker** that inspects any public website's certificate.

Built with Next.js 16, React 19, Tailwind CSS 4 and [`acme-client`](https://github.com/publishlab/node-acme-client).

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

## Configuration

All settings are optional. See [`.env.example`](.env.example) for the full list.

| Variable | Default | Purpose |
| --- | --- | --- |
| `NEXT_PUBLIC_SITE_NAME` | `Codeeit SSL` | Name in the navbar and page title |
| `NEXT_PUBLIC_COMPANY_NAME` | `Codeeit Technologies` | Footer, legal pages, metadata |
| `NEXT_PUBLIC_SITE_URL` | `https://codeeit.co.tz` | Canonical URL for Open Graph metadata |
| `NEXT_PUBLIC_LOGO_PATH` | `/images/codeeit-logo.png` | Logo and favicon |
| `NEXT_PUBLIC_SUPPORT_EMAIL` | `support@codeeit.co.tz` | Contact links |
| `NEXT_PUBLIC_WHATSAPP_NUMBER` | `255672232334` | WhatsApp button (leave empty to hide it) |
| `NEXT_PUBLIC_ENABLE_VERCEL_ANALYTICS` | `false` | Enable Vercel Web Analytics |
| `RATE_LIMIT_ORDERS_PER_HOUR` | `10` | New certificate orders per IP per hour |
| `RATE_LIMIT_GENERATE_PER_MIN` | `5` | Issue attempts per IP per minute |
| `RATE_LIMIT_VERIFY_PER_MIN` | `30` | DNS checks per IP per minute |
| `RATE_LIMIT_CHECKER_PER_MIN` | `20` | SSL checks per IP per minute |

`NEXT_PUBLIC_*` values are baked in at build time, so rebuild after you change them. To use your own logo, drop it in `public/` and point `NEXT_PUBLIC_LOGO_PATH` at it.

## Deployment

### Vercel

Import the repository in Vercel and add any environment variables you need. The API routes already use the Node.js runtime with a 60-second limit, which certificate issuance needs.

### Docker

```bash
docker build -t ssl-generator .
docker run -p 3000:3000 --env-file .env.local ssl-generator
```

`NEXT_PUBLIC_*` variables are read at **build** time. To rebrand a Docker image, put them in `.env.local` (or `.env.production`) before you run `docker build`.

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

The server is **stateless** and stores nothing. The ACME account key and order URL go back to the browser, which keeps them in `localStorage` until the certificate is issued. The certificate's private key is created on the server, sent to the browser once, and never stored or logged. If you need the private key to never leave the user's machine, generate a CSR locally instead.

## Project structure

```
app/
  api/ssl/          API routes (create-order, verify, generate, checker)
  ssl-generator/    Main page
  privacy/, terms/  Legal pages
components/ssl/     Page sections (generator, checker, guides, ...)
components/ui/      shadcn/ui components
lib/                site-config, domain validation, rate limiting
```

## Notes and limits

- Let's Encrypt has [rate limits](https://letsencrypt.org/docs/rate-limits/). For example, there's a cap on duplicate certificates per week. Test with staging mode first.
- The in-memory rate limiter is per process. On serverless platforms, or with several instances, use a shared store such as Redis for strict limits.
- Certificates last 90 days. Use the renewal reminder, or move to an automated client (certbot, acme.sh, Caddy) for servers you control.
