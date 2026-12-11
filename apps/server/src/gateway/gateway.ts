import type { FastifyInstance } from 'fastify';
import type { WebSocket } from 'ws';
import { HEARTBEAT_INTERVAL_MS, type ClientFrame, type ServerFrame } from '@omni/shared';
import type { Ctx } from '../context';
import { authenticate } from '../services/auth';
import { buildReady } from '../services/ready';
import { broadcastPresence, loadPresencePrefs } from '../services/users';
import type { Conn } from './hub';

function send(socket: WebSocket, frame: ServerFrame) {
  if (socket.readyState === 1) socket.send(JSON.stringify(frame));
}

/**
 * Realtime gateway. Protocol:
 *   server: hello -> client: identify{token} -> server: ready{...} -> dispatches
 *   client sends heartbeat every interval; server closes silent sockets.
 * Clients that reconnect simply identify again and receive a fresh ready.
 */
export function gatewayRoutes(app: FastifyInstance, ctx: Ctx) {
  ctx.hub.onPresenceChange = (userId) => {
    ctx.defer(() => broadcastPresence(ctx, userId));
  };

  const sweep = setInterval(() => {
    const cutoff = Date.now() - HEARTBEAT_INTERVAL_MS * 2.5;
    for (const c of ctx.hub.all()) if (c.lastHeartbeat < cutoff) c.socket.terminate();
  }, HEARTBEAT_INTERVAL_MS);
  sweep.unref();
  app.addHook('onClose', async () => clearInterval(sweep));

  app.get('/gateway', { websocket: true }, (socket: WebSocket) => {
    let conn: Conn | null = null;
    let identifying = false;
    let frames = 0;
    const frameWindow = setInterval(() => (frames = 0), 10_000);
    const identifyTimeout = setTimeout(() => {
      if (!conn) socket.close(4003, 'identify timeout');
    }, 15_000);

    send(socket, { op: 'hello', d: { heartbeatInterval: HEARTBEAT_INTERVAL_MS } });

    socket.on('message', async (raw: Buffer) => {
      if (++frames > 120) {
        socket.close(4008, 'rate limited');
        return;
      }
      if (raw.length > 16_384) {
        socket.close(4009, 'frame too large');
        return;
      }
      let frame: ClientFrame;
      try {
        frame = JSON.parse(raw.toString('utf8'));
      } catch {
        socket.close(4002, 'invalid frame');
        return;
      }
      try {
        switch (frame.op) {
          case 'identify': {
            if (conn || identifying) return;
            identifying = true;
            let claims: { userId: string; sessionId: string };
            try {
              claims = await authenticate(ctx, frame.d?.token);
            } catch {
              send(socket, { op: 'invalid_session', d: { reason: 'unauthorized' } });
              socket.close(4004, 'unauthorized');
              return;
            }
            await loadPresencePrefs(ctx, claims.userId);
            const ready = await buildReady(ctx, claims.userId, claims.sessionId);
            if (socket.readyState !== 1) return;
            conn = {
              id: `${claims.sessionId}:${Math.random().toString(36).slice(2)}`,
              userId: claims.userId,
              sessionId: claims.sessionId,
              socket,
              seq: 0,
              servers: new Set(ready.servers.map((s) => s.server.id)),
              active: frame.d?.active !== false,
              lastHeartbeat: Date.now(),
              platform: String(frame.d?.client?.platform ?? 'unknown').slice(0, 20),
            };
            ctx.hub.add(conn);
            clearTimeout(identifyTimeout);
            send(socket, { op: 'ready', d: ready });
            ctx.sql`UPDATE sessions SET last_used_at = now() WHERE id = ${claims.sessionId}`.catch(() => {});
            break;
          }
          case 'heartbeat':
            if (conn) conn.lastHeartbeat = Date.now();
            send(socket, { op: 'heartbeat_ack', d: null });
            break;
          case 'app_state':
            if (conn) conn.active = !!frame.d?.active;
            break;
          case 'voice_state':
            if (conn && frame.d) {
              await ctx.voice.updateSelf(conn.userId, {
                selfMute: !!frame.d.selfMute,
                selfDeaf: !!frame.d.selfDeaf,
                video: !!frame.d.video,
                screen: !!frame.d.screen,
              });
            }
            break;
          default:
            break;
        }
      } catch (e) {
        ctx.log.error({ err: e }, 'gateway frame failed');
      }
    });

    socket.on('close', () => {
      clearInterval(frameWindow);
      clearTimeout(identifyTimeout);
      if (conn) ctx.hub.remove(conn);
    });
    socket.on('error', () => socket.terminate());
  });
}
