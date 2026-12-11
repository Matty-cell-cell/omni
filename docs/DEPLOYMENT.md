# Deploying OMNI

An OMNI deployment is three services: the API (this repo's server), PostgreSQL, and a LiveKit media server for voice and video. `docker-compose.yml` runs all three, plus an optional Caddy front end for HTTPS.

People who use OMNI never pay. Running a server does cost money, and this page lists every cost and every credential so nothing is a surprise.

## Quick start with Docker Compose

On a Linux machine with Docker:

```sh
cp .env.example .env
# Fill in POSTGRES_PASSWORD, JWT_SECRET, MEDIA_SECRET, LIVEKIT_API_SECRET (openssl rand -hex 32 for each;
# use hex, since / and + in a base64 password break the database URL)
docker compose up -d
curl http://localhost:4000/health        # {"ok":true,...,"voice":true}
```

The API applies database migrations when it starts. Uploaded media lives in the `media` volume, the database in `pgdata`.

### With HTTPS (recommended for anything beyond a LAN)

Phones refuse plain HTTP outside development, and browsers require HTTPS for microphone access. Point two DNS names at the machine, for example `api.example.org` and `rtc.example.org`, then in `.env`:

```
API_DOMAIN=api.example.org
LIVEKIT_DOMAIN=rtc.example.org
PUBLIC_URL=https://api.example.org
LIVEKIT_PUBLIC_URL=wss://rtc.example.org
LIVEKIT_NODE_IP=<the machine's public IP>
TRUST_PROXY=true
```

and run `docker compose --profile tls up -d`. Caddy obtains Let's Encrypt certificates automatically (ports 80 and 443 must be reachable).

### Firewall

| Port | Protocol | What |
|---|---|---|
| 80, 443 | TCP | Caddy (HTTPS for the API and LiveKit signalling) |
| 7881 | TCP | WebRTC media over TCP, a fallback when UDP is blocked |
| 50000–50100 | UDP | WebRTC media (voice and video) |
| 4000, 7880 | TCP | Only if you don't use the Caddy profile |

Each person in a call uses a couple of UDP ports, so 101 ports covers a few dozen simultaneous participants. For larger servers, widen the range in `docker-compose.yml` (both the LiveKit config and the port mapping). On Linux, LiveKit recommends `network_mode: host` for heavy use, because Docker's port mapping adds overhead for large UDP ranges.

### Very restrictive networks (TURN)

Some corporate and school networks block UDP and unusual TCP ports. LiveKit includes a TURN server for this, but it needs a TLS certificate for its own domain, so it is not enabled in the default compose file. To enable it, add a `turn:` section to the LiveKit config in `docker-compose.yml` (`enabled: true`, `domain`, `tls_port: 5349` and certificate files) and open that port. See LiveKit's deployment documentation. Without TURN, people on such networks can still use OMNI's text features. Voice will fail to connect for them, and the app says so instead of pretending to connect.

## Without Docker

```sh
npm ci -w @omni/server
npm run build -w @omni/server      # bundles to apps/server/dist with the SQL migrations
NODE_ENV=production node apps/server/dist/index.js
```

with the environment variables from `.env.example` (as plain `KEY=value` variables, and `DATABASE_URL` pointing at your PostgreSQL 16). `node apps/server/dist/migrate.js` applies migrations without starting the server. Run LiveKit from its official binary or image (v1.14.0 is what OMNI is tested against), with a webhook pointing at `<API>/api/v1/webhooks/livekit`.

The server runs as a **single instance**. Realtime fan-out, presence and rate limits are kept in memory, so two API processes behind a load balancer would not see each other's connections. One instance on a modest machine handles thousands of connected people. Scaling past one instance would mean moving that state to a shared bus (PostgreSQL LISTEN/NOTIFY or Redis); this is not built.

### Backups

- Database: `docker compose exec postgres pg_dump -U omni omni > omni-$(date +%F).sql`, on a schedule, copied off the machine.
- Media: the `media` volume (`/data/media` inside the server container).

## Building the app for your server

The app reads its server address at build time:

```sh
cd apps/mobile
EXPO_PUBLIC_API_URL=https://api.example.org EXPO_PUBLIC_WEB_URL=https://example.org npx expo export   # or eas build
```

`EXPO_PUBLIC_WEB_URL` is where invite links point. If you host the web build (`npx expo export --platform web`, then serve `apps/mobile/dist` from any static host), invite links open in a browser; otherwise they use the app's `omni://` link scheme.

Native apps need a development or release build (EAS Build, or `npx expo run:ios` / `run:android` locally). Expo Go is not enough because voice uses native WebRTC modules.

## Credentials an operator supplies

Nothing below is needed for text messaging to work. Each missing item turns off one capability, and the app tells people about it.

| Credential | Needed for | Where it comes from | Without it |
|---|---|---|---|
| `JWT_SECRET`, `MEDIA_SECRET` | Signing sign-in tokens and media links | Generate locally (`openssl rand -hex 32`) | The server refuses to start in production |
| `POSTGRES_PASSWORD` | Database | Generate locally | Required |
| `LIVEKIT_API_KEY`, `LIVEKIT_API_SECRET` | Voice and video | Generate locally; the same pair goes to LiveKit and the API | Voice channels and calls show "not set up on this server" |
| `SMTP_URL`, `MAIL_FROM` | Email verification, password reset, alerts when a password or email address changes | Any SMTP provider, or your own mail server | Emails are written to the server log only, so password reset by email doesn't reach anyone |
| Expo project + `PUSH_ENABLED=true` (`EXPO_ACCESS_TOKEN` optional) | Push notifications | An Expo account (free); the app built with EAS | No push; people still get notifications while the app is open, and in the Activity tab |
| Firebase Cloud Messaging credentials | Push on Android | Firebase project (free), uploaded to EAS | No push on Android |
| Apple Push Notification service key | Push on iOS | Apple Developer Program, uploaded to EAS | No push on iOS |
| Domain names + DNS | HTTPS | Any registrar | Only usable on a LAN or for development |
| TURN certificate | Calls from networks that block UDP | Let's Encrypt (free) for a TURN domain | Calls fail on those networks only |

## Running costs

These are the operator's costs. OMNI has no way to charge the people using it and never will. Prices are approximate and change; check current offers.

| Item | Typical cost | Notes |
|---|---|---|
| Server (API + PostgreSQL + LiveKit on one machine) | about $10–40 per month | A 2 vCPU / 4 GB virtual server is plenty for a community of a few hundred active people. Text chat is light; voice and video are what grow the bill. |
| Bandwidth for voice and video | Often included up to a few TB per month; beyond that about $0.01–0.09 per GB depending on provider | LiveKit forwards each person's stream to everyone else in the call. Voice is roughly 40 kbit/s per stream: a 10-person voice channel sends about 9 × 40 kbit/s to each person, about 3.6 Mbit/s in total, which is roughly 1.6 GB per hour. Video at 0.5–2.5 Mbit/s per stream is 10 to 50 times that. |
| Media storage | Disk on the same machine, or about $0.01–0.03 per GB-month on block storage | Images are re-encoded and previews are small. Deleted media is removed by a background job. |
| Email | Free tiers commonly cover a few thousand messages a month; otherwise a few dollars | Only sent for verification, password resets and security alerts. OMNI never sends marketing or "you're missing out" email. |
| Domain | about $10–15 per year | TLS certificates are free (Let's Encrypt via Caddy). |
| Push notifications | Free | Expo's push service, FCM and APNs don't charge per message. |
| Apple Developer Program | $99 per year | Required by Apple to distribute any iOS app, including through TestFlight. |
| Google Play developer account | $25 once | Required to publish on Google Play. Android builds can also be installed directly. |
| App builds | Free if built locally (Xcode on a Mac for iOS, Android Studio for Android); EAS Build has a free tier with queued builds | No paid service is required to build. |

A small community server is therefore about $10–40 a month plus a domain, and the app store accounts are one-time or yearly costs for whoever publishes the app, not per server.

## Operating notes

- `STAFF_USERNAMES` gives listed accounts platform staff rights: they can see and resolve reports across all servers. Keep this list short.
- Rate limits (sign-ups per network, logins, messages, joins) are fixed in code (`apps/server/src/lib/ratelimit.ts`). They prevent abuse; there is no way to pay to raise them, by design.
- Logs are JSON on stdout. Authorization headers are redacted.
- The server sends a reconnect signal to connected apps when it restarts, so deploys don't leave people stuck on a dead connection.
