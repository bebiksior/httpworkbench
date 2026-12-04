<p align="center">
  <img width=50 src="./assets/logo.svg" alt="HTTP Workbench"><br>
  HTTP testing platform for security researchers<br><br>
  <img src="https://img.shields.io/github/license/bebiksior/httpworkbench?style=flat">
  <img src="https://img.shields.io/github/stars/bebiksior/httpworkbench?style=flat">
  <img src="https://img.shields.io/github/v/release/bebiksior/httpworkbench?style=flat">
</p>

---

HTTP Workbench is a platform for testing HTTP requests and temporarily hosting your PoC pages.

You can use HTTP Workbench by either self-hosting it on your own server or using the hosted version at [httpworkbench.com](https://httpworkbench.com/).

This is a v2 version of `ssrf.cvssadvisor.com` which was originally meant for testing HTTP/DNS interactions for SSRF testing, but I ended up using it more for hosting quick PoC testing pages. This project is still a work in progress - once we finish all milestones in the roadmap, it will fully replace ssrf.cvssadvisor.com.

One thing stays the same: it will be as easy as before to create new instances. That's why there's a guest mode where you don't even need to create an account to get started. The main goal is to keep this tool very simple and quick to use.

> [!WARNING]
> This project is still in beta. The self-hosting setup process is not great yet and will be improved over time. Expect some rough edges and manual configuration steps.

<p align="center">
  <img src="./assets/demo-home.png" alt="HTTP Workbench Home Page" height=650>
</p>

## Roadmap to v1

- [x] Username/password authentication for self-hosted deployments
- [x] DNS support
- [x] better documentation
- [ ] better self host setup process
- [ ] multi-domain setup

## Roadmap after v1

- [ ] Caido plugin integration

## Features

### Tab autocompletion

<img src="./assets/demo-autocomplete.gif" alt="TAB Autocomplete Demo">

### Proof of Concept Builder

<img src="./assets/demo-pocbuilder.gif" alt="POC Builder Demo">

## API

HTTP Workbench exposes a public REST API for managing instances and reading their HTTP/DNS interaction logs programmatically.

### Authentication

Create a scoped API key in the dashboard under **Settings → API Keys**. To test, send this:

```bash
curl https://httpworkbench.com/api/instances \
  -H "Authorization: Bearer hwb_<id>_<secret>"
```

### Scopes

| Scope              | Grants                                                         |
| ------------------ | -------------------------------------------------------------- |
| `instances:read`   | List and read your instances                                   |
| `instances:write`  | Create, replace, rename, lock, publish, extend, and clear logs |
| `instances:delete` | Delete instances                                               |
| `logs:read`        | Read instance logs                                             |
| `logs:stream`      | Stream live logs over MCP and the WebSocket endpoint           |
| `mailboxes:read`   | List mailboxes and read their messages                         |
| `mailboxes:write`  | Create, update, lock, extend and delete mailboxes and messages |
| `mailboxes:send`   | Send email from a mailbox                                      |
| `phones:read`      | List phone numbers and read their SMS                          |
| `phones:write`     | Wake lines                                                     |

### Reference

The full OpenAPI specification is served at `/api/openapi.json`

```bash
# Create an instance
curl -X POST https://httpworkbench.com/api/instances \
  -H "Authorization: Bearer hwb_<id>_<secret>" \
  -H "Content-Type: application/json" \
  -d '{"raw":"HTTP/1.1 200 OK\r\nContent-Type: text/plain\r\n\r\nhello"}'

# Read its logs (paginate with nextCursor)
curl "https://httpworkbench.com/api/instances/<id>/logs?limit=50" \
  -H "Authorization: Bearer hwb_<id>_<secret>"
```

## Self-Hosting

### Prerequisites

- Docker and Docker Compose
- Domain with Cloudflare DNS
- Google OAuth credentials, only for Google sign-in ([setup guide](https://developers.google.com/identity/protocols/oauth2))
- Cloudflare API token with DNS permissions
- Optional for DNS query logging: ability to delegate a DNS subdomain (or a second domain) and expose public UDP/TCP port 53

### Quick Start

1. Clone the repository:

```bash
git clone https://github.com/bebiksior/httpworkbench.git
cd httpworkbench
```

2. Run the setup wizard:

```bash
./scripts/setup.sh
```

You can also run it with Bun:

```bash
bun run setup
```

The wizard will:

- Domain configuration
- Password or Google OAuth sign-in
- Cloudflare API token setup
- Write `.env` for you
- Show the exact DNS records to create
- Pause while you make changes
- Re-check DNS and health endpoints before moving on

3. Follow the guided steps in the wizard.

The base setup will have you create:

- `A yourdomain.com` → Your server IP
- `A ns1.yourdomain.com` → Your server IP
- `A ns2.yourdomain.com` → Your server IP
- `NS instances.yourdomain.com` → `ns1.yourdomain.com`
- `NS instances.yourdomain.com` → `ns2.yourdomain.com`
- Google OAuth redirect URI, only for Google sign-in: `https://yourdomain.com/api/auth/google/callback`

Cloudflare proxy settings:

- `yourdomain.com`: `Proxied` is fine and usually preferred for the main app, but `DNS only` also works
- `ns1.yourdomain.com`: `DNS only`
- `ns2.yourdomain.com`: `DNS only`
- `NS` records are just `NS` records; there is no proxy toggle for them

Caddy trusts `CF-Connecting-IP` only when the TCP connection comes from one of
Cloudflare's [published proxy ranges](https://www.cloudflare.com/ips/). A
request sent directly to the origin uses its socket address instead, even if it
supplies a spoofed `CF-Connecting-IP` or forwarding header. The ranges are kept
in `Caddyfile`; compare them with Cloudflare's current
[IPv4](https://www.cloudflare.com/ips-v4/) and
[IPv6](https://www.cloudflare.com/ips-v6/) lists when upgrading a self-hosted
deployment.

The wizard can start the stack for you, or you can run the compose command yourself at the end. The first startup may take a few minutes to build images and provision SSL certificates.

### Password authentication

With `AUTH_MODE=password` (the wizard default) Google credentials aren't needed. Create or reset an account with:

```bash
docker compose exec backend bun run user:password admin
```

### Interaction Hostnames

HTTP Workbench uses a delegated child zone, which defaults to `instances.yourdomain.com`, for both HTTP and DNS interaction logging.

That means a hostname like `abc.instances.yourdomain.com` is used for:

- HTTP/HTTPS interaction logging
- DNS interaction logging

To make that work:

- Keep your main app domain on Cloudflare
- Delegate `instances.yourdomain.com` to `ns1.yourdomain.com` and `ns2.yourdomain.com`
- Open public UDP and TCP port `53`
- Make sure public `80` and `443` also reach the VPS directly for the delegated interaction zone
- Start with:

```bash
docker compose -f docker-compose.yml -f docker-compose.dns.yml up -d --build
```

The main app certificate still uses Cloudflare DNS challenge. Instances share one wildcard certificate for `*.instances.yourdomain.com`, issued by DNS challenge through the `INSTANCES_ACME_CHALLENGE_DOMAIN` alias that the app's DNS server answers. A wildcard covers a single label, so `abc.instances.yourdomain.com` works over HTTPS while deeper names such as `probe.abc.instances.yourdomain.com` are logged over plain HTTP and DNS only.

The bare interaction domain (`instances.yourdomain.com`) redirects to the main app.

#### Separate instances domain

Instances serve arbitrary pages, so on a subdomain of the app they are same-site with it: they can set cookies for `yourdomain.com` and their requests to the app count as same-site. To keep them apart, put instances on a second registered domain instead, for example `yourdomain-interact.com`:

```bash
DOMAIN=yourdomain.com
FRONTEND_URL=https://yourdomain.com
INSTANCES_DOMAIN=yourdomain-interact.com
INSTANCES_ACME_CHALLENGE_DOMAIN=_acme-challenge.instances-wildcard.yourdomain.com
DNS_NAMESERVERS=ns1.yourdomain.com,ns2.yourdomain.com
```

The setup wizard offers this choice. The DNS setup changes as follows:

- In Cloudflare, keep the `A` records for `yourdomain.com`, `ns1.yourdomain.com` and `ns2.yourdomain.com`, and skip the `NS` records.
- At the registrar of `yourdomain-interact.com`, turn off DNSSEC (remove any DS records), because the app serves the zone unsigned. Then set its nameservers to `ns1.yourdomain.com` and `ns2.yourdomain.com`. Do not add it to Cloudflare: the app's DNS server answers the whole zone, including `_acme-challenge.yourdomain-interact.com`, so the wildcard certificate is still issued through the Cloudflare zone of `yourdomain.com`.
- Some registries only accept nameservers that exist as registered hosts. If the registrar rejects `ns1.yourdomain.com`, register `ns1.yourdomain.com` and `ns2.yourdomain.com` with your server IP as nameserver hosts (glue records) at the registrar of `yourdomain.com` first.

The nameservers and `DOMAIN` must stay outside `INSTANCES_DOMAIN`, because every name in that zone is served as an instance; the backend refuses to start otherwise.

#### Moving instances to a new domain

Changing `INSTANCES_DOMAIN` moves every instance and mailbox to the new domain. To keep hosts already handed out under the old domain working, list it in `INSTANCES_DOMAIN_ALIASES`:

```bash
INSTANCES_DOMAIN=yourdomain-interact.com
INSTANCES_DOMAIN_ALIASES=instances.yourdomain.com
```

Hosts under an alias keep resolving and logging HTTP, HTTPS, DNS and SMTP interactions, and mail to them still reaches mailboxes. The app shows and hands out only `INSTANCES_DOMAIN`. Keep the old delegation in place (the `NS instances.yourdomain.com` records in Cloudflare): the app's DNS server answers `_acme-challenge` for every alias, so each alias gets its own wildcard certificate the same way. Several aliases are separated by commas.

The frontend image's entrypoint turns `INSTANCES_DOMAIN_ALIASES` into Caddy site addresses. A deployment that builds its own Caddy image has to run `packages/frontend/caddy-entrypoint.sh` too, or aliases only work over DNS and SMTP.

Because the delegated interaction zone is `DNS only`, HTTP interactions reach
Caddy directly and are logged and rate-limited by the connection's source
address. Do not proxy this zone through Cloudflare: doing so changes protocol
behavior and makes every interaction originate from a Cloudflare proxy.

### Email (SMTP) interaction logging

HTTP Workbench can also receive email sent to any instance hostname and record it as an `SMTP` interaction alongside HTTP and DNS hits. A message sent to `anything@abc.instances.yourdomain.com` is logged against instance `abc`. The server only accepts and logs mail — it never relays or delivers it anywhere.

To enable it:

- Set `SMTP_ENABLED=true` (and optionally `SMTP_PORT`, default `25`) in your `.env`
- Open public TCP port `25` directly to the backend with the SMTP overlay:

```bash
docker compose -f docker-compose.yml -f docker-compose.smtp.yml up -d --build
```

You can combine it with the DNS overlay:

```bash
docker compose -f docker-compose.yml -f docker-compose.dns.yml -f docker-compose.smtp.yml up -d --build
```

No extra DNS records are required. Sending mail servers fall back to a host's `A` record when it has no `MX` record (RFC 5321 "implicit MX"), and instance hostnames already resolve to your server. The only requirements are that instance `A` records point at the real origin IP (a Cloudflare-proxied/orange-cloud record will not work for SMTP) and that public TCP port `25` reaches the backend. The server accepts plaintext on port 25 and does not advertise STARTTLS, so senders deliver over plaintext.

### Mailboxes

With SMTP enabled, the **Mail** view creates temporary mailboxes, separate from instances. A mailbox lives at `<id>.instances.yourdomain.com` and receives mail sent to any address at that host, so one mailbox can tell several signups apart by local part (`admin+reset@<id>.instances.yourdomain.com`). Mailboxes are also available over the API and MCP (`create_mailbox`, `watch_mailbox`, `read_message`, `send_email`, ...).

Mailboxes expire after 2 weeks unless extended. Lock a mailbox to keep it from being deleted. On self-hosted servers, **Keep forever** removes a mailbox's expiration.

Sending is off by default. Enable it with `SMTP_SENDING_ENABLED=true` and pick how mail leaves the server. Mail is sent from the mailbox address and can carry attachments (1 MB per message). For MIME and filename parser testing, `POST /api/mailboxes/:id/send-raw` and the `send_raw_email` MCP tool send a hand-built message unchanged, as long as its `From` header is an address at the mailbox host.

#### SMTP2GO (recommended)

1. In [SMTP2GO](https://www.smtp2go.com/), add your main domain (`yourdomain.com`) under **Sending → Verified Senders** and create the DNS records it shows. Verifying the main domain also covers every mailbox host under `instances.yourdomain.com`. With a [separate instances domain](#separate-instances-domain), verify that domain instead: the app's DNS server answers its zone, so list the CNAME records SMTP2GO shows in `INSTANCES_DNS_CNAMES` as `name=target` pairs separated by commas, for example `INSTANCES_DNS_CNAMES=em123.yourdomain-interact.com=return.smtp2go.net,s123._domainkey.yourdomain-interact.com=dkim.smtp2go.net`, and restart the backend.
2. Create a user under **Sending → SMTP Users**.
3. Set its credentials:

```bash
SMTP_SENDING_ENABLED=true
SMTP2GO_USERNAME=your-smtp-user
SMTP2GO_PASSWORD=your-smtp-password
```

Mail goes through `mail.smtp2go.com` on port 2525 with STARTTLS, which hosting providers rarely block.

#### Other SMTP relay

Set `SMTP_RELAY_URL` to `smtp://user:pass@smtp.example.com:587` for STARTTLS or `smtps://user:pass@smtp.example.com:465` for implicit TLS. The provider must allow sending from subdomains of a verified domain, because every mailbox has its own host.

#### Direct delivery

Without a relay, mail is delivered straight to each recipient's MX server over port 25. Many hosts block outbound port 25, and large providers reject unauthenticated mail, so this mostly suits testing. Mail servers that resolve to private addresses are refused.

Mail to other mailboxes and instances on the same server is delivered locally. Each user can send 30 messages per hour.

### Phones

The **Phones** view shows the numbers rented in your own SMS provider account and the SMS they receive, with the verification code parsed out. Connect an account under **Settings → Phones**; [Textverified](https://www.textverified.com) is supported. Each user connects their own account, and its numbers and SMS are only visible to that user. Phones are also available over the API and MCP (`list_phones`, `list_sms`, `watch_phone`, `wake_phone`). HTTP Workbench never rents, renews or cancels numbers.

A Textverified API key can spend the account's balance, and Textverified has no read-only or scoped keys, so the server has to keep the key to sign in when an agent calls it. Keys are stored encrypted with AES-256-GCM under `CREDENTIALS_ENCRYPTION_KEY`, bound to the user they belong to, and the API only ever returns their last four characters. The setup wizard generates the key; otherwise create one with `openssl rand -base64 32`. Without it the server refuses to store provider credentials. Keep it out of database backups: the database alone cannot decrypt anything.

The key is independent of `JWT_SECRET`, so either can be rotated without affecting the other. To rotate it, move the old value to `CREDENTIALS_ENCRYPTION_PREVIOUS_KEYS` (comma-separated), set a new `CREDENTIALS_ENCRYPTION_KEY` and restart: stored credentials are re-encrypted with the new key on start, after which the previous key can be removed. Credentials saved before `CREDENTIALS_ENCRYPTION_KEY` existed were encrypted with a key derived from `JWT_SECRET`; they keep working and are re-encrypted with the new key on the first start after it is set. Losing the key means users have to save their credentials again.

### Database migration backups

Before applying new migrations to an existing database, the backend creates a
consistent SQLite snapshot in the persistent data volume:

```text
${DATA_DIR}/db.sqlite.pre-migration-<appliedCount>-to-<availableCount>.backup
```

The deterministic file is retained and reused if startup is retried. No backup
is created for a fresh database or when every migration is already applied.

If an upgrade fails, stop the stack and list the available snapshots (do not
use `docker compose down -v`, which deletes the data volume):

```bash
docker compose down
docker compose run --rm --no-deps --entrypoint sh backend \
  -c 'ls -1 /app/data/*.backup'
```

Then substitute the selected filename below. This preserves the failed database
for diagnosis, restores the snapshot, and removes SQLite sidecars that belong to
the failed database:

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

Finally, check out the previous application version and rebuild the stack before
starting it again. A database restored to a pre-migration snapshot must not be
started with the failed/new application version.

```bash
git checkout PREVIOUS_GIT_REF
docker compose up -d --build
```

## Your Data

HTTP Workbench stores just the basics in a local SQLite database: your Google ID (not the email) or username and password hash for login, when you created your account, your PoC pages, webhooks, API keys, encrypted phone provider credentials if you add any, and the HTTP/DNS interaction logs (including IPs, headers, DNS questions, and request details). This is all needed for the app to work properly.

Full transparency: I never tried to access any data of users on ssrf.cvssadvisor.com, the old version didn't even have a proper database, it was all stored in the memory :D. However, it technically is possible that I can access this data. I'm happy to hear some suggestions to make this more secure for you guys, to be 100% sure that I can't access your data you can self-host this tool - that's why it's open-source.

## Contributing

Contributions are welcome! Please feel free to submit a Pull Request or a Issue.

Thanks a lot to [Sim4n6](https://github.com/Sim4n6) for multiple feature ideas!

## License

MIT License - see [LICENSE](LICENSE) for details
