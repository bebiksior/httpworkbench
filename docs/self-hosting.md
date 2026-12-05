# Self-Hosting

## Prerequisites

- Docker and Docker Compose
- A domain on Cloudflare DNS and a Cloudflare API token with DNS edit permissions
- Google OAuth credentials, only if you want Google sign-in ([setup guide](https://developers.google.com/identity/protocols/oauth2))
- Public UDP/TCP port `53` for DNS logging, and TCP port `25` for SMTP/mailboxes (both optional)

## Quick Start

1. Clone the repo and run the setup wizard:

```bash
git clone https://github.com/bebiksior/httpworkbench.git
cd httpworkbench
./scripts/setup.sh
```

You can also run `bun run setup`. The wizard configures your domain, auth mode, Cloudflare token, and `.env`, prints the exact DNS records to add, and checks DNS and health endpoints before finishing.

2. Add the DNS records in Cloudflare (default setup):

| Type | Name                       | Target               | Cloudflare Proxy      |
| ---- | -------------------------- | -------------------- | --------------------- |
| `A`  | `yourdomain.com`           | Your server IP       | Proxied (or DNS only) |
| `A`  | `ns1.yourdomain.com`       | Your server IP       | DNS only              |
| `A`  | `ns2.yourdomain.com`       | Your server IP       | DNS only              |
| `NS` | `instances.yourdomain.com` | `ns1.yourdomain.com` | N/A                   |
| `NS` | `instances.yourdomain.com` | `ns2.yourdomain.com` | N/A                   |

3. Start the stack (the wizard can do this for you):

```bash
# Base (HTTP/HTTPS)
docker compose up -d --build

# With DNS interaction logging (port 53)
docker compose -f docker-compose.yml -f docker-compose.dns.yml up -d --build

# With DNS + SMTP/mailboxes (ports 53 and 25)
docker compose -f docker-compose.yml -f docker-compose.dns.yml -f docker-compose.smtp.yml up -d --build
```

The first startup takes a few minutes to build images and provision SSL certificates.

## Authentication

Password auth (`AUTH_MODE=password`) is the wizard default and does not need Google OAuth. Create or reset a user with:

```bash
docker compose exec backend bun run user:password admin
```

If you use Google OAuth instead, add `https://yourdomain.com/api/auth/google/callback` as an authorized redirect URI.

## Interaction Domains & DNS

HTTP Workbench uses a delegated zone (by default `instances.yourdomain.com`) for HTTP, HTTPS, DNS, and SMTP interactions.

- Open public UDP/TCP port `53` and make sure ports `80` and `443` reach the server directly (do not proxy the interaction zone through Cloudflare).
- Single-label hosts (`abc.instances.yourdomain.com`) are covered by a wildcard TLS certificate via `INSTANCES_ACME_CHALLENGE_DOMAIN`. Deeper labels (`probe.abc.instances.yourdomain.com`) work over HTTP and DNS only.
- The bare interaction domain (`instances.yourdomain.com`) redirects to the main app.

### Using a Separate Domain for Instances

Because instances serve arbitrary pages, hosting them on a subdomain of the app makes them same-site with it. To isolate them, put instances on a second domain (for example `yourdomain-interact.com`). The setup wizard offers this option.

```bash
DOMAIN=yourdomain.com
FRONTEND_URL=https://yourdomain.com
INSTANCES_DOMAIN=yourdomain-interact.com
INSTANCES_ACME_CHALLENGE_DOMAIN=_acme-challenge.instances-wildcard.yourdomain.com
DNS_NAMESERVERS=ns1.yourdomain.com,ns2.yourdomain.com
```

DNS changes:

1. In Cloudflare for `yourdomain.com`, keep the `A` records for `yourdomain.com`, `ns1`, and `ns2`, and skip the `NS` records.
2. At the registrar of `yourdomain-interact.com`, disable DNSSEC (remove any `DS` records) and set its nameservers to `ns1.yourdomain.com` and `ns2.yourdomain.com`. Do not add it to Cloudflare.
3. If the registrar rejects the nameservers, register `ns1` and `ns2` as glue records at the registrar of `yourdomain.com` first.

Keep `DOMAIN` and `DNS_NAMESERVERS` outside `INSTANCES_DOMAIN`, otherwise the backend will refuse to start.

### Moving Instances to a New Domain

If you change `INSTANCES_DOMAIN` later, keep old instance and mailbox hostnames working by listing previous domains in `INSTANCES_DOMAIN_ALIASES` (comma-separated):

```bash
INSTANCES_DOMAIN=yourdomain-interact.com
INSTANCES_DOMAIN_ALIASES=instances.yourdomain.com
```

Keep the old DNS delegation in place so ACME wildcard certs keep renewing for the alias. If you build a custom Caddy image, make sure it runs `packages/frontend/caddy-entrypoint.sh` so aliases are registered for HTTPS as well as DNS and SMTP.

## SMTP & Mailboxes

### Receiving Mail

Set `SMTP_ENABLED=true` in `.env`, open TCP port `25`, and include `docker-compose.smtp.yml`.

- Mail to `anything@<id>.instances.yourdomain.com` is logged as an SMTP interaction on that instance (never relayed).
- No `MX` record is needed: senders fall back to the instance `A` record. The server accepts plaintext on port `25` without STARTTLS.
- With SMTP enabled, the **Mail** view lets you create temporary catch-all mailboxes at `<id>.instances.yourdomain.com`. Mailboxes expire after 2 weeks unless extended, locked, or set to **Keep forever** (self-hosted).

### Sending Mail from Mailboxes

Outbound mail is disabled by default. Enable it with `SMTP_SENDING_ENABLED=true` and pick one delivery method (30 messages/hour per user, up to 1 MB per message; mail to local mailboxes/instances is always delivered locally).

#### SMTP2GO (recommended)

1. Verify `yourdomain.com` in [SMTP2GO](https://www.smtp2go.com/) under **Sending → Verified Senders** and add the DNS records it provides.
   - If you use a separate instances domain, verify that domain instead and pass its CNAME records via `INSTANCES_DNS_CNAMES` (`name=target,name=target`), then restart the backend.
2. Create an SMTP user under **Sending → SMTP Users**.
3. Add the credentials to `.env`:

```bash
SMTP_SENDING_ENABLED=true
SMTP2GO_USERNAME=your-smtp-user
SMTP2GO_PASSWORD=your-smtp-password
```

Mail is sent via `mail.smtp2go.com:2525` with STARTTLS.

#### Other SMTP Relay

Set `SMTP_RELAY_URL` to `smtp://user:pass@smtp.example.com:587` (STARTTLS) or `smtps://user:pass@smtp.example.com:465` (implicit TLS). The relay must allow sending from subdomains of your verified domain.

#### Direct Delivery

If neither `SMTP2GO_*` nor `SMTP_RELAY_URL` is set, mail is sent directly to the recipient's MX over port `25`. Most VPS providers block outbound port `25`, so this is mainly useful for local testing.

## Phones (Textverified)

Users can connect their own [Textverified](https://www.textverified.com) account under **Settings → Phones** to view rented numbers and parsed SMS verification codes. HTTP Workbench never rents, renews, or cancels numbers.

Provider API keys are encrypted at rest with AES-256-GCM using `CREDENTIALS_ENCRYPTION_KEY`:

- The setup wizard generates this key automatically, or create one with `openssl rand -base64 32`.
- Keep it separate from database backups so a DB dump alone cannot decrypt stored keys.
- To rotate the key without breaking saved credentials, move the old key to `CREDENTIALS_ENCRYPTION_PREVIOUS_KEYS` (comma-separated), set the new `CREDENTIALS_ENCRYPTION_KEY`, and restart. Stored keys re-encrypt on startup, after which you can remove the old key.

## Cloudflare & Trusted Proxy IPs

Caddy only trusts `CF-Connecting-IP` from Cloudflare's [published IP ranges](https://www.cloudflare.com/ips/) listed in `Caddyfile`. Direct requests to the origin always use the socket IP. When upgrading, check `Caddyfile` against Cloudflare's current [IPv4](https://www.cloudflare.com/ips-v4/) and [IPv6](https://www.cloudflare.com/ips-v6/) lists.

## Database Migration Backups

Before running new migrations on an existing database, the backend writes a SQLite snapshot to:

```text
${DATA_DIR}/db.sqlite.pre-migration-<applied>-to-<available>.backup
```

To roll back a failed upgrade:

1. Stop the stack (do not use `down -v`) and list available backups:

```bash
docker compose down
docker compose run --rm --no-deps --entrypoint sh backend -c 'ls -1 /app/data/*.backup'
```

2. Back up the failed DB and restore the chosen snapshot:

```bash
docker compose run --rm --no-deps --entrypoint sh backend -ec '
  backup=/app/data/REPLACE_WITH_BACKUP_FILENAME
  failed="/app/data/db.sqlite.failed-$(date -u +%Y%m%dT%H%M%SZ)"
  cp /app/data/db.sqlite "$failed"
  test ! -f /app/data/db.sqlite-wal || cp /app/data/db.sqlite-wal "$failed-wal"
  test ! -f /app/data/db.sqlite-shm || cp /app/data/db.sqlite-shm "$failed-shm"
  cp "$backup" /app/data/db.sqlite
  rm -f /app/data/db.sqlite-wal /app/data/db.sqlite-shm
'
```

3. Check out the previous version and rebuild before starting:

```bash
git checkout PREVIOUS_GIT_REF
docker compose up -d --build
```
