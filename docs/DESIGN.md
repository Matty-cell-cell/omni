# Design

OMNI should feel like a well-made tool you trust with your conversations: calm, legible, quick to use with one thumb. It should not look like a template, and it should not try to hold your attention longer than you meant to stay.

## Principles

1. **Content first.** Messages, names and faces carry the colour and weight. Chrome is neutral and quiet.
2. **One accent.** A single accent colour marks what is interactive, selected or yours. Everything else is a warm neutral. The person picks the accent; every option is free.
3. **Flat, with hairlines.** Lists are full-width rows separated by 1-pixel borders, not stacks of rounded cards. Sheets slide up from the bottom for actions, so controls stay within thumb reach.
4. **Shape means something.** Servers are rounded squares; people are circles. Presence uses a shape as well as a colour (a filled dot, a crescent, a bar, a ring), so it reads without colour vision.
5. **No decoration for its own sake.** No gradients, glass, glow, blur, illustrations of abstract blobs, confetti, or numbers invented to make a screen look busy. Empty states say what the screen is for and offer the next useful action.
6. **Honest states.** If something isn't available (voice not configured, a call blocked by message settings, screen sharing on a phone), the app says so in plain words instead of showing a control that fails.
7. **Respect attention.** Badges count things that are actually for you (mentions, DMs, requests). There are no streaks, "X is waiting for you" nudges, or engagement-driven notifications.

## Identity

The mark is a thick ring left open at the upper right: a conversation with room to join. It appears in the app icon (marigold on near-black), on the welcome screen and in About. The wordmark sets **OMNI** in Atkinson Hyperlegible Next Bold with wide tracking. The icon set is generated from the same geometry by `apps/mobile/scripts/icons.mjs`.

## Colour

Surfaces are warm neutrals, like paper and ink, instead of the blue-greys most chat apps use.

| Token | Light | Dark | Black (OLED) |
|---|---|---|---|
| bg | `#FAF9F6` | `#121211` | `#000000` |
| surface | `#FFFFFF` | `#1A1A18` | `#0E0E0D` |
| surface2 (inputs, pressed) | `#F0EFEA` | `#24231F` | `#1A1A18` |
| border | `#E3E1DA` | `#2F2E2A` | `#262523` |
| text | `#1B1B19` | `#EDECE7` | same as dark |
| textMuted | `#5D5B54` | `#A6A49B` | same as dark |

Accents: Marigold (default), Persimmon, Moss, Lagoon, Cobalt, Iris, Rose, Graphite. Each has a fill (buttons, badges, selection), a colour for text on that fill, and separate "ink" shades for accent-coloured text on light and dark backgrounds. Every pairing was checked against WCAG at 4.5:1 or better. Graphite inverts on dark themes so it stays visible.

Danger, success and warning colours are used only for their meaning (destructive actions, connected, caution), never as decoration.

## Type

**Atkinson Hyperlegible Next**, designed by the Braille Institute for legibility: distinct letterforms for I/l/1 and O/0 matter in usernames and codes. One family throughout, in a short scale:

| Style | Size / line | Weight |
|---|---|---|
| title | 22 / 28 | Bold |
| heading | 17 / 22 | SemiBold |
| body | 16 / 22 | Regular |
| small | 14 / 19 | Regular |
| caption | 12.5 / 16 | Medium |
| label (section headers) | 12.5 / 16, tracked +0.6 | SemiBold |

No giant display headings. Screen titles are 17–22 pt; hierarchy comes from weight, colour and spacing. All sizes scale with the system text size and the in-app text size setting (85%–140%).

## Space and shape

Spacing steps: 2, 4, 8, 12, 16, 20, 24, 32. Rows are at least 44 pt tall (the minimum comfortable touch target). Screen gutters are 16. Corner radii: 6 (small chips), 10 (inputs, buttons), 14 (sheets, tiles), 12 for server icons. A "compact" message density tightens vertical spacing for people who prefer it.

## Icons

Phosphor icons, regular weight, filled for the active state (selected tab, active mute). Icons accompany labels; standalone icon buttons always have an accessibility label.

## Motion

Short and functional: sheets slide up, screens push, toasts fade in and out (150–200 ms). Nothing bounces, and nothing loops except loading spinners. With reduced motion turned on (or following the system setting), transitions become instant.

## Layout patterns

- **Tabs:** Home (servers), Messages, Discover, Activity, You. Five destinations, reachable with a thumb.
- **Server screen:** server header with banner, then categories and channels as rows. The current voice participants show under each voice channel.
- **Conversation:** grouped messages (consecutive messages from one person share a header), day dividers, a composer pinned to the bottom with attachment, emoji and send. Long-press opens the message action sheet (reply, react, edit, pin, copy, report, delete).
- **Settings:** grouped rows with section labels and short explanations under any setting whose effect isn't obvious.
- **Voice:** a grid of tiles (avatar or video), with a green ring around whoever is speaking and controls in a bottom bar: mute, deafen, camera, share screen where supported, and leave. The bar above the tabs keeps the call visible everywhere else.
