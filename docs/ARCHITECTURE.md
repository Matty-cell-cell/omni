# Architecture

```
 ┌──────────────┐  HTTPS /api/v1   ┌──────────────────────┐   SQL   ┌────────────┐
 │  OMNI app    │ ───────────────▶ │  API server          │ ──────▶ │ PostgreSQL │
 │  (Expo / RN) │  WSS /gateway    │  Fastify + gateway   │         └────────────┘
 │              │ ◀══════════════▶ │                      │ ──▶ disk: media files
 │              │                  │                      │ ──▶ SMTP, Expo push
 │              │  WebRTC (UDP)    └─────────┬────────────┘
 │              │ ◀══════════════▶ ┌─────────▼────────────┐
 └──────────────┘  WSS signalling  │  LiveKit (SFU)       │  webhooks → API
                                   └──────────────────────┘
```

Three processes: the API, PostgreSQL and LiveKit. The API is the only thing that makes decisions about who may do what. LiveKit forwards media and does nothing else on its own: it accepts a participant only with a short-lived token the API minted after checking permissions.

## Repository

- `packages/shared`: TypeScript used by both sides. Domain types, the realtime protocol (`gateway.ts`), permission bits and the permission calculation (`permissions.ts`), limits (`limits.ts`), the markdown/mention tokenizer (`markdown.ts`) and id helpers. Keeping the permission calculation here means the app can hide controls a person can't use, while the server runs the **same function** to enforce it.
- `apps/server`: the API. `routes/` validates input (zod) and calls `services/`, which hold the logic and SQL. `gateway/` is the realtime connection hub. `lib/` has storage, media processing, tokens, rate limiting, link previews, mail and push transports. `db/migrations` holds plain SQL migrations applied at startup.
- `apps/mobile`: the app. `src/app` is the file-based route tree (expo-router). `src/features` holds screen components grouped by area. `src/lib` has the API client, gateway client, store, voice and settings. `src/ui` and `src/theme` hold the design system.

## Server

**HTTP API.** REST under `/api/v1`. Every route that touches a server or channel asks the `PermissionService` for the caller's effective permissions on that object first. Server memberships, roles, overwrites and channel metadata are cached in memory and invalidated on change.

**Permissions.** 64-bit flags (`bigint`). Base permissions are `@everyone` plus every role the member has; Administrator and the owner get everything. Channel permissions then apply overwrites in order: `@everyone` deny/allow, role deny/allow (combined), member deny/allow. Threads inherit their parent channel. Timed-out members are reduced to view and read history. Members of 18+ channels must be adults by their stated birth date. Role hierarchy: you can only act on members whose highest role is below yours, and only grant permissions you hold.

**Realtime gateway.** One WebSocket per app session at `/gateway`. The server sends `hello`, the client sends `identify` with its access token, and the server answers with `ready`: everything needed to draw the app (servers with their channels and roles, DMs, friends, read states, presences, notification settings, voice states). After that, changes arrive as `dispatch` frames with a sequence number. Fan-out is permission-aware: a message in a private channel is only sent to connections whose user can view that channel, computed per user at send time. Heartbeats detect dead connections. The client reconnects with backoff, and on reconnect gets a fresh `ready` rather than replaying missed events.

**Identity and sessions.** Passwords are hashed with Argon2id. Sign-in returns a 15-minute access token (JWT, HS256) and a refresh token that is stored only as a hash and rotated on each use. Reusing an old refresh token outside a short grace window revokes the session. Changing the password revokes other sessions. Optional TOTP two-step sign-in with one-time backup codes.

**Ids.** 64-bit time-ordered ids (milliseconds since the OMNI epoch, a worker id and a sequence), sent as strings. Sorting by id is sorting by time, which is how message history is paged.

**Messages.** Content is stored as written, with mentions in a canonical `<@id>`, `<#id>`, `<@&roleId>` form; the composer converts `@name` to that form when you pick a suggestion. The server re-parses content with the shared tokenizer to decide who was mentioned, and only keeps mentions of people who can see the channel. Link previews are fetched by the server (so the app never contacts third-party sites on its own), with private and loopback addresses blocked to prevent server-side request forgery, size and time limits, and only Open Graph and HTML metadata read.

**Media.** Uploads go to `DATA_DIR/media` through a small storage interface (local disk is implemented; an S3-compatible backend would implement the same three methods). Images are re-encoded with `sharp`, which strips location and camera metadata and makes a preview size. Profile images are cropped to fixed sizes. Attachment URLs are signed with `MEDIA_SECRET` and expire, so a link copied out of a private conversation stops working. Types that could run script in a browser are always served as downloads.

**Voice.** `POST /voice/join` checks Connect, Speak, Video and user limits, then mints a LiveKit token (5-minute validity, room = channel) with exactly the publish rights the member has. Server mute is enforced by LiveKit, not by the app. LiveKit webhooks (`participant_joined` / `participant_left`) keep the `voice_states` table accurate, and a reconciliation job compares it with LiveKit's room list every minute. DM and group calls create a `calls` row, ring the other participants (realtime event plus push) and stop ringing after a minute.

**Notifications.** Created server-side from messages (mentions, replies, DMs), friend requests and moderation events, filtered by each person's notification levels, mutes and quiet hours. If the person has no foreground app session, a push goes out through Expo's push service. Nothing is sent to bring people back to the app: there are no digests, streaks or "you haven't visited" messages.

**Moderation.** Reports are stored with the reported content snapshotted, so deleting the message doesn't erase the evidence. Server moderators see reports about their server; platform staff (configured by username) see all. Every moderation action and settings change writes an audit-log entry, with before/after values and the reason. Warnings, timeouts, kicks and bans also create moderation cases visible in the member's history. Raid protection pauses new joins for an hour when more than max(15, 10% of members) people join within a minute, notifies moderators and logs it.

**Safety defaults for under-18s.** Birth date is required at sign-up (minimum age 13). People under 18 start with DMs limited to friends, friend requests limited to people in shared servers, message-request notifications off, and media from strangers blurred, and they cannot open 18+ channels. They can change their own privacy settings, but the 18+ restriction is enforced by the server.

**Background jobs** run in the API process: removing orphaned uploads (15 min), deleting unreferenced media files (5 min), pruning expired sessions, invites and old notifications (hourly), clearing expired custom statuses (1 min), and voice-state reconciliation (1 min).

**Limits.** All rate limits and size limits are in code and apply to everyone equally (`packages/shared/src/limits.ts`, `apps/server/src/lib/ratelimit.ts`). They exist to stop abuse and protect the server. There is no tier that raises them.

## App

**State.** A zustand store holds everything from `ready` and dispatches: servers, channels, roles, members, DMs, users, presences, voice states, read states. It is the single source for "what exists right now". Paged and searchable data (message history, member lists, search results, audit logs) uses TanStack Query, and incoming realtime events patch the query cache, so a new message appears in an open conversation without refetching.

**Navigation.** expo-router with a stack over five bottom tabs: Home (servers), Messages, Discover, Activity and You. Server, channel, voice and settings screens push onto the stack. The voice connection lives outside the navigation tree, so leaving the voice screen keeps the call running, and a strip above the tab bar shows it.

**Offline and errors.** Sending shows the message immediately and marks it failed with a retry if the server rejects it. When the gateway drops, the app shows a quiet "Reconnecting" state and refreshes on reconnect. Unknown or deleted channels show an explanation instead of an empty screen.

**Voice.** `livekit-client` on the web, `@livekit/react-native` with `react-native-webrtc` natively. Per-person volume is stored locally. Speaking indicators come from LiveKit's audio-level analysis. Screen sharing uses `getDisplayMedia` on the web. On iOS and Android it is not implemented (it needs a Broadcast Upload Extension and a media-projection foreground service), so the control is hidden there; viewing someone else's shared screen works everywhere.

**Accessibility.** Every control has an accessibility label and role. Text sizes follow the system setting plus an in-app scale. Reduced motion turns off transitions. High contrast strengthens borders and secondary text. States shown with icons (muted, deafened, speaking, unread) are also given in each control's accessibility label.
