# OMNI

Communication should be free. All of it.

OMNI is a mobile app for talking with friends and communities: direct messages, group chats, servers with channels, voice and video. Every feature is available to everyone. There are no subscriptions, premium tiers, paid cosmetics, boosts, ads or AI features, and nothing is held back to sell later. People who run an OMNI server pay for the machine it runs on; the people using it never pay anything.

## What's here

```
apps/mobile      Expo (React Native) app for iOS and Android; also runs on the web
apps/server      API and realtime gateway (Node 22, Fastify, PostgreSQL)
packages/shared  Types, permission bits, limits and markdown parsing used by both
deploy/          Dockerfile for the server, Caddy config for HTTPS
docs/            Architecture, design, and deployment (including running costs)
```

## Features

- **Accounts**: profiles with avatar, banner, pronouns and bio; custom status; friends, blocking, private notes; mutual servers and friends; two-step sign-in (TOTP) with backup codes; password reset by email; session list with sign-out of other devices; data export; account deletion.
- **Servers**: public or private, discovery with real member counts only, invites with expiry and use limits, roles with a full permission system, per-channel overrides, ownership transfer, verification levels, raid protection.
- **Channels**: text, voice, announcement, forum (posts with tags) and media; categories; reordering; slow mode; 18+ channels.
- **Messages**: realtime delivery, edit, delete, replies, reactions, attachments (images, video, files), link previews, mentions, markdown, pins, search, typing and read indicators (read receipts can be turned off, and then you don't see others' either).
- **Voice and video**: server voice channels, DM and group calls with ringing, mute, deafen, per-person volume, camera, speaking indicators, automatic reconnection, and a voice bar that stays while you move around the app. Screen sharing works in the web build; the iOS and Android apps can watch a shared screen but cannot start one yet (see below).
- **Notifications**: per-server and per-channel levels, mutes with expiry, quiet hours, "ignore @everyone", message requests from people you don't know.
- **Safety and moderation**: reports with reasons (including self-harm guidance), a report queue for moderators, warnings, timeouts, kicks, bans, moderation history, an audit log, automatic invite pause during join floods, and stricter defaults for people under 18.
- **Settings**: account, profile, privacy, notifications, appearance (system, light, dark and black themes; eight accent colours; text size; density; 24-hour clock), and accessibility (reduced motion, high contrast, underlined links, wider spacing).

## Running it locally

To try OMNI on your phone with the server on your own computer, follow [docs/PHONE-SETUP.md](docs/PHONE-SETUP.md): a setup script writes the settings, and Docker runs everything else.

For development:

Requirements: Node 22, PostgreSQL 16. LiveKit is optional and only needed for voice and video.

```sh
npm install
createdb omni                                  # or: psql -c "CREATE DATABASE omni"
cp apps/server/.env.example apps/server/.env   # adjust DATABASE_URL if needed
npm run dev:server                             # API on http://localhost:4000 (applies migrations)
npm run seed:dev -w @omni/server               # optional: accounts alex/sam/rin, password omni-dev-password
npm run dev:mobile                             # Expo dev server; press w for the web build
```

The app finds the API on port 4000 of the machine running the Expo dev server. For a phone, the app needs a development build: voice uses native WebRTC modules that Expo Go doesn't include (`npx expo run:android` or `npx expo run:ios` in `apps/mobile`, or an EAS development build).

To try voice locally, run a LiveKit server (`docker run --rm -p 7880:7880 -p 7881:7881 -p 50000-50100:50000-50100/udp livekit/livekit-server:v1.14.0 --dev` works for a quick test; its key and secret are `devkey` / `secret`). Then set the `LIVEKIT_*` lines in `apps/server/.env`. Use your computer's LAN address in `LIVEKIT_URL` so phones can reach it.

## Tests

```sh
npm test                    # shared package (22 tests) + server (83 tests, against a real PostgreSQL database omni_test)
npm run typecheck           # all three packages
LIVEKIT_BIN=/path/to/livekit-server npm test -w @omni/server   # adds 6 voice tests with real WebRTC clients
```

The server tests need a PostgreSQL user `omni` (password `omni`) that can create the `omni_test` database. Override with `TEST_DATABASE_URL`.

## Status

Everything listed under Features is implemented against the real backend, with permissions enforced on the server. What has been verified, and how:

- Server: 83 integration tests and 22 shared-package tests, plus 6 voice tests against a real LiveKit server and headless Chromium WebRTC clients.
- App: driven in a browser (the Expo web build) with Playwright across every screen in light and dark themes. Real two-person voice and video calls went through LiveKit: joining, speaking indicators, mute, camera video, the persistent voice bar, and a DM call that rings and is answered.
- Native builds: the iOS and Android JavaScript bundles compile, and `expo prebuild` applies every native plugin. The app has **not** yet been run on a physical phone or simulator during development, so device-specific behaviour (audio routing, background audio, push delivery, permissions prompts) is untested.
- Not exercised end-to-end because they need outside accounts: real push delivery (needs FCM/APNs credentials), real email delivery (needs SMTP), and TURN relaying for very restrictive networks.
- Screen sharing from the iOS and Android apps is not implemented: it needs an iOS Broadcast Upload Extension and an Android media-projection foreground service. The button is hidden on those platforms rather than shown and broken.

See [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md) for what an operator has to supply, and what it costs.

## Docs

- [Architecture](docs/ARCHITECTURE.md)
- [Design](docs/DESIGN.md)
- [Try it on your phone](docs/PHONE-SETUP.md)
- [Deployment and running costs](docs/DEPLOYMENT.md)
