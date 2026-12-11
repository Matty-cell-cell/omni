/// <reference lib="dom" />
/**
 * End-to-end voice test against a real LiveKit media server and real WebRTC clients
 * (headless Chromium with fake microphone and camera).
 *
 * Opt-in: set LIVEKIT_BIN to a livekit-server binary. It is started on 127.0.0.1:7880
 * with a generated config whose webhooks point at this test's OMNI server.
 */
import { spawn, type ChildProcess } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import { createRequire } from 'node:module';
import { networkInterfaces, tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Permission } from '@omni/shared';
import { GatewayClient, call, joinVia, makeServer, register, sleep, startHarness, type Harness, type TestUser } from './helpers';

const BIN = process.env.LIVEKIT_BIN;
const OMNI_PORT = 4199;
const LK_PORT = 7880;
const KEY = 'omnitest';
const SECRET = 'omni-test-secret-that-is-long-enough-1234567890';

const require_ = createRequire(import.meta.url);

function lanAddress(): string {
  for (const list of Object.values(networkInterfaces())) {
    for (const a of list ?? []) if (a.family === 'IPv4' && !a.internal) return a.address;
  }
  return '127.0.0.1';
}

describe.skipIf(!BIN)('voice with a real media server', () => {
  let h: Harness;
  let lk: ChildProcess;
  let browser: import('playwright').Browser;
  let owner: TestUser;
  let alice: TestUser;
  let bob: TestUser;
  let quiet: TestUser;
  let srv: Awaited<ReturnType<typeof makeServer>>;
  let voiceChannel: string;
  const lkLog: string[] = [];
  let pageServer: Server;
  let pageUrl: string;

  beforeAll(async () => {
    h = await startHarness(
      { LIVEKIT_URL: `ws://127.0.0.1:${LK_PORT}`, LIVEKIT_API_KEY: KEY, LIVEKIT_API_SECRET: SECRET },
      { port: OMNI_PORT },
    );
    const dir = mkdtempSync(path.join(process.env.TMPDIR ?? tmpdir(), 'omni-lk-'));
    const conf = path.join(dir, 'livekit.yaml');
    writeFileSync(
      conf,
      [
        `port: ${LK_PORT}`,
        'development: true',
        'rtc:',
        '  tcp_port: 7881',
        '  port_range_start: 50000',
        '  port_range_end: 50200',
        '  use_external_ip: false',
        // Browsers don't gather loopback candidates, so media goes over the machine's real interface.
        `  node_ip: ${lanAddress()}`,
        'keys:',
        `  ${KEY}: ${SECRET}`,
        'webhook:',
        `  api_key: ${KEY}`,
        '  urls:',
        `    - http://127.0.0.1:${OMNI_PORT}/api/v1/webhooks/livekit`,
        'logging:',
        '  level: info',
      ].join('\n'),
    );
    lk = spawn(BIN!, ['--config', conf], { stdio: ['ignore', 'pipe', 'pipe'] });
    lk.stdout!.on('data', (d) => lkLog.push(String(d)));
    lk.stderr!.on('data', (d) => lkLog.push(String(d)));
    for (let i = 0; i < 50; i++) {
      try {
        if ((await fetch(`http://127.0.0.1:${LK_PORT}/`)).ok) break;
      } catch {
        /* not up yet */
      }
      await sleep(200);
    }

    pageServer = createServer((_req, res) => {
      res.writeHead(200, { 'content-type': 'text/html' });
      res.end('<!doctype html><title>voice</title>');
    });
    await new Promise<void>((r) => pageServer.listen(0, '127.0.0.1', r));
    pageUrl = `http://127.0.0.1:${(pageServer.address() as { port: number }).port}/`;

    const { chromium } = require_('playwright') as typeof import('playwright');
    browser = await chromium.launch({
      args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', '--autoplay-policy=no-user-gesture-required'],
    });

    owner = await register(h, 'voicehost');
    alice = await register(h, 'voicealice');
    bob = await register(h, 'voicebob');
    quiet = await register(h, 'voicequiet');
    srv = await makeServer(h, owner);
    voiceChannel = srv.channels.Lounge!;
    for (const u of [alice, bob, quiet]) await joinVia(h, owner, srv.channels.general!, u);
  }, 60_000);

  afterAll(async () => {
    await browser?.close();
    pageServer?.close();
    lk?.kill('SIGTERM');
    await h?.close();
  });

  // The package's exports map hides the UMD build, so find it next to the resolved entry.
  const umd = () => {
    const entry = require_.resolve('livekit-client');
    const dist = entry.slice(0, entry.lastIndexOf('/dist/') + '/dist/'.length);
    return readFileSync(path.join(dist, 'livekit-client.umd.js'), 'utf8');
  };

  /** A browser tab that joins a room the way the app does, and records what it hears and sees. */
  async function client(user: TestUser) {
    const page = await browser.newPage();
    page.on('pageerror', (e) => console.error(`[${user.username}]`, e));
    // A real local page: media devices need a secure context (127.0.0.1 is one), and
    // Chromium only lets local pages reach local addresses.
    await page.goto(pageUrl);
    await page.addScriptTag({ content: umd() });
    await page.addScriptTag({
      content: `
        window.state = { tracks: [], disconnected: null, permissions: [], errors: [] };
        window.join = async (url, token) => {
          const LK = window.LivekitClient;
          const room = new LK.Room({ adaptiveStream: false, dynacast: false });
          window.room = room;
          room.on(LK.RoomEvent.TrackSubscribed, (track, pub, participant) => {
            window.state.tracks.push({ kind: track.kind, source: pub.source, from: participant.identity });
          });
          room.on(LK.RoomEvent.TrackUnsubscribed, (track, pub, participant) => {
            window.state.tracks = window.state.tracks.filter((t) => !(t.from === participant.identity && t.source === pub.source));
          });
          room.on(LK.RoomEvent.Disconnected, (reason) => { window.state.disconnected = reason ?? 'unknown'; });
          room.on(LK.RoomEvent.ParticipantPermissionsChanged, () => {
            window.state.permissions.push(room.localParticipant.permissions);
          });
          await room.connect(url, token);
          return room.localParticipant.identity;
        };
        window.mic = async (on) => {
          try { await window.room.localParticipant.setMicrophoneEnabled(on); return 'ok'; }
          catch (e) { return 'error: ' + e.message; }
        };
        window.camera = async (on) => {
          try { await window.room.localParticipant.setCameraEnabled(on); return 'ok'; }
          catch (e) { return 'error: ' + e.message; }
        };
        window.published = () => [...window.room.localParticipant.trackPublications.values()].map((p) => p.source);
        window.leave = async () => { await window.room.disconnect(); return 'ok'; };
      `,
    });
    const join = async (channelId = voiceChannel) => {
      const res = await call(h, 'POST', '/voice/join', user.token, { channelId });
      if (res.status !== 200) throw new Error(`join failed ${res.status} ${JSON.stringify(res.body)}`);
      expect(res.body.url).toBe(`ws://127.0.0.1:${LK_PORT}`);
      await page.evaluate(([url, token]) => (window as any).join(url, token), [res.body.url, res.body.token] as const);
      return res.body;
    };
    const state = () => page.evaluate(() => (window as any).state);
    const waitFor = async (pred: (s: any) => boolean, what: string, ms = 10_000) => {
      const end = Date.now() + ms;
      while (Date.now() < end) {
        const s = await state();
        if (pred(s)) return s;
        await sleep(150);
      }
      throw new Error(`${user.username}: timed out waiting for ${what}: ${JSON.stringify(await state())}`);
    };
    /** Hanging up in the app: disconnects from the media server and closes the tab. */
    const leave = async () => {
      await page.evaluate(() => (window as any).leave());
      await page.close();
    };
    return { page, join, leave, state, waitFor, mic: (on: boolean) => page.evaluate((v) => (window as any).mic(v), on), camera: (on: boolean) => page.evaluate((v) => (window as any).camera(v), on), published: () => page.evaluate(() => (window as any).published()) };
  }

  async function dbState(userId: string) {
    const [row] = await h.ctx.sql<{ channel_id: string; confirmed: boolean; participant_sid: string | null }[]>`SELECT channel_id, confirmed, participant_sid FROM voice_states WHERE user_id = ${userId}`;
    return row ?? null;
  }

  async function until<T>(fn: () => Promise<T>, pred: (v: T) => boolean, what: string, ms = 10_000): Promise<T> {
    const end = Date.now() + ms;
    let v = await fn();
    while (!pred(v) && Date.now() < end) {
      await sleep(150);
      v = await fn();
    }
    if (!pred(v)) throw new Error(`timed out waiting for ${what}: ${JSON.stringify(v)}\n${lkLog.slice(-20).join('')}`);
    return v;
  }

  it('two people hear each other, and the server tracks who is connected', async () => {
    const watcher = await GatewayClient.connect(h, owner.token);
    const a = await client(alice);
    const b = await client(bob);
    await a.join();
    await b.join();
    expect(await a.mic(true)).toBe('ok');
    expect(await b.mic(true)).toBe('ok');
    await b.waitFor((s) => s.tracks.some((t: any) => t.from === alice.id && t.kind === 'audio'), 'alice audio');
    await a.waitFor((s) => s.tracks.some((t: any) => t.from === bob.id && t.kind === 'audio'), 'bob audio');
    // Webhooks confirm both connections.
    await until(() => dbState(alice.id), (r) => !!r?.confirmed && !!r.participant_sid, 'alice confirmed');
    await until(() => dbState(bob.id), (r) => !!r?.confirmed, 'bob confirmed');
    await watcher.waitFor('VOICE_STATE_UPDATE', (d) => d.userId === alice.id && d.channelId === voiceChannel);
    // Camera is optional and works the same way.
    expect(await a.camera(true)).toBe('ok');
    await b.waitFor((s) => s.tracks.some((t: any) => t.from === alice.id && t.kind === 'video'), 'alice camera');
    expect(await a.camera(false)).toBe('ok');

    // Hanging up: the media server tells OMNI right away.
    await b.leave();
    await until(() => dbState(bob.id), (r) => r === null, 'bob removed after leaving', 5_000);
    await watcher.waitFor('VOICE_STATE_DELETE', (d) => d.userId === bob.id, 5_000);
    // The app being killed (no goodbye): the media server notices after its departure timeout.
    await a.page.close();
    await until(() => dbState(alice.id), (r) => r === null, 'alice removed after vanishing', 45_000);
    watcher.close();
  }, 120_000);

  it('server mute takes the microphone away live, and lifting it gives it back', async () => {
    const a = await client(alice);
    const b = await client(bob);
    await a.join();
    await b.join();
    expect(await a.mic(true)).toBe('ok');
    await b.waitFor((s) => s.tracks.some((t: any) => t.from === alice.id && t.kind === 'audio'), 'alice audio');
    await until(() => dbState(alice.id), (r) => !!r?.confirmed, 'alice confirmed');
    const r = await call(h, 'POST', `/servers/${srv.id}/members/${alice.id}/voice`, owner.token, { mute: true });
    expect(r.status).toBe(204);
    await a.waitFor((s) => s.permissions.some((p: any) => p && p.canPublish === false), 'publish permission revoked');
    await b.waitFor((s) => !s.tracks.some((t: any) => t.from === alice.id && t.kind === 'audio'), 'alice audio gone');
    // A member without Mute members can't do this.
    expect((await call(h, 'POST', `/servers/${srv.id}/members/${alice.id}/voice`, bob.token, { mute: false })).status).toBe(403);
    await call(h, 'POST', `/servers/${srv.id}/members/${alice.id}/voice`, owner.token, { mute: false });
    await a.waitFor((s) => s.permissions.some((p: any) => p && p.canPublish === true), 'publish permission restored');
    expect(await a.mic(true)).toBe('ok');
    await b.waitFor((s) => s.tracks.some((t: any) => t.from === alice.id && t.kind === 'audio'), 'alice audio back');
    await a.leave();
    await b.leave();
    await until(() => dbState(alice.id), (v) => v === null, 'cleanup', 5_000);
  }, 90_000);

  it('people without Speak can listen but cannot publish a microphone', async () => {
    const listeners = await call(h, 'POST', `/servers/${srv.id}/roles`, owner.token, { name: 'Listener' });
    await call(h, 'PATCH', `/servers/${srv.id}/members/${quiet.id}`, owner.token, { roles: [listeners.body.id] });
    await call(h, 'PUT', `/channels/${voiceChannel}/permissions/${listeners.body.id}`, owner.token, { type: 'role', allow: '0', deny: Permission.SPEAK.toString() });
    const q = await client(quiet);
    const a = await client(alice);
    const joined = await q.join();
    expect(joined.canSpeak).toBe(false);
    await a.join();
    expect(await a.mic(true)).toBe('ok');
    await q.waitFor((s) => s.tracks.some((t: any) => t.from === alice.id && t.kind === 'audio'), 'listener hears alice');
    // The token doesn't allow a microphone, so publishing fails...
    expect(await q.mic(true)).toMatch(/^error/);
    expect(await q.published()).not.toContain('microphone');
    // ...and nothing reaches anyone else.
    await sleep(1000);
    expect(await a.state().then((s) => s.tracks.some((t: any) => t.from === quiet.id))).toBe(false);
    await q.leave();
    await a.leave();
    await until(() => dbState(quiet.id), (v) => v === null, 'cleanup', 5_000);
    await call(h, 'DELETE', `/channels/${voiceChannel}/permissions/${listeners.body.id}`, owner.token);
  }, 90_000);

  it('a moderator can disconnect someone, and a timeout disconnects too', async () => {
    const a = await client(alice);
    await a.join();
    await until(() => dbState(alice.id), (r) => !!r?.confirmed, 'alice confirmed');
    const r = await call(h, 'POST', `/servers/${srv.id}/members/${alice.id}/voice`, owner.token, { disconnect: true });
    expect(r.status).toBe(204);
    await a.waitFor((s) => s.disconnected !== null, 'alice disconnected');
    expect(await dbState(alice.id)).toBeNull();
    await a.page.close();

    const b = await client(bob);
    await b.join();
    await until(() => dbState(bob.id), (v) => !!v?.confirmed, 'bob confirmed');
    await call(h, 'POST', `/servers/${srv.id}/members/${bob.id}/timeout`, owner.token, { seconds: 60 });
    await b.waitFor((s) => s.disconnected !== null, 'bob disconnected by timeout');
    // And can't rejoin while timed out.
    expect((await call(h, 'POST', '/voice/join', bob.token, { channelId: voiceChannel })).status).toBe(403);
    await call(h, 'POST', `/servers/${srv.id}/members/${bob.id}/timeout`, owner.token, { seconds: 0 });
    await b.page.close();
  }, 90_000);

  it('reconnecting with a fresh token keeps the voice state', async () => {
    const first = await client(alice);
    await first.join();
    const before = await until(() => dbState(alice.id), (r) => !!r?.participant_sid, 'first session');
    // The app reconnects (e.g. after a network change) in a new connection.
    const second = await client(alice);
    await second.join();
    await first.waitFor((s) => s.disconnected !== null, 'old session replaced');
    const after = await until(() => dbState(alice.id), (r) => !!r?.participant_sid && r.participant_sid !== before!.participant_sid, 'new session');
    await sleep(1500);
    expect((await dbState(alice.id))?.participant_sid).toBe(after!.participant_sid);
    await first.page.close();
    await second.leave();
    await until(() => dbState(alice.id), (v) => v === null, 'cleanup', 5_000);
  }, 90_000);

  it('direct calls ring the other person and connect both', async () => {
    const { makeFriends } = await import('./helpers');
    await makeFriends(h, alice, bob);
    const dm = await call(h, 'POST', '/users/@me/channels', alice.token, { recipientIds: [bob.id] });
    const bobGw = await GatewayClient.connect(h, bob.token);
    const started = await call(h, 'POST', `/channels/${dm.body.id}/call`, alice.token);
    expect(started.status).toBe(200);
    await bobGw.waitFor('CALL_RING', (d) => d.channelId === dm.body.id);
    const a = await client(alice);
    const b = await client(bob);
    await a.page.evaluate(([url, token]) => (window as any).join(url, token), [started.body.url, started.body.token] as const);
    await b.join(dm.body.id);
    expect(await a.mic(true)).toBe('ok');
    await b.waitFor((s) => s.tracks.some((t: any) => t.from === alice.id && t.kind === 'audio'), 'bob hears alice in call');
    await a.leave();
    await b.leave();
    await bobGw.waitFor('CALL_END', (d) => d.channelId === dm.body.id, 5_000);
    const msgs = await call(h, 'GET', `/channels/${dm.body.id}/messages`, alice.token);
    const callMsg = msgs.body.find((m: any) => m.type === 'call');
    expect(callMsg).toBeTruthy();
    bobGw.close();
  }, 90_000);
});
