import { AppState, type AppStateStatus, Platform } from 'react-native';
import type { ClientFrame, ServerFrame } from '@omni/shared';
import { tokens } from './api';
import { APP_VERSION, GATEWAY_URL } from './config';
import { applyDispatch, applyReady, setGatewayStatus, sweepTyping } from './store';

/**
 * The real-time connection. Reconnects with backoff after network loss, refreshes the access
 * token when the server rejects it, and tells the server when the app is in the background
 * so push notifications go to the phone instead.
 */
class Gateway {
  private ws: WebSocket | null = null;
  private heartbeat: ReturnType<typeof setInterval> | null = null;
  private retryTimer: ReturnType<typeof setTimeout> | null = null;
  private typingTimer: ReturnType<typeof setInterval> | null = null;
  private attempts = 0;
  private running = false;
  private acked = true;
  private appState: AppStateStatus = (AppState.currentState as AppStateStatus | null) ?? 'active';
  private appStateSub: { remove(): void } | null = null;

  start() {
    if (this.running) return;
    this.running = true;
    this.appStateSub = AppState.addEventListener('change', (s) => {
      const wasActive = this.appState === 'active';
      this.appState = s;
      const active = s === 'active';
      if (active !== wasActive) this.send({ op: 'app_state', d: { active } });
      // Coming back to the foreground: reconnect straight away instead of waiting out a backoff.
      if (active && !this.ws) this.connectNow();
    });
    this.typingTimer = setInterval(sweepTyping, 2000);
    this.connect();
  }

  stop() {
    this.running = false;
    this.appStateSub?.remove();
    this.appStateSub = null;
    if (this.typingTimer) clearInterval(this.typingTimer);
    if (this.retryTimer) clearTimeout(this.retryTimer);
    this.cleanup();
    setGatewayStatus('idle');
  }

  send(frame: ClientFrame) {
    if (this.ws?.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify(frame));
  }

  /** Used by the connection banner's "Try again" and when the network comes back. */
  connectNow() {
    if (!this.running) return;
    if (this.retryTimer) clearTimeout(this.retryTimer);
    this.retryTimer = null;
    this.attempts = 0;
    if (!this.ws) this.connect();
  }

  private cleanup() {
    if (this.heartbeat) clearInterval(this.heartbeat);
    this.heartbeat = null;
    if (this.ws) {
      this.ws.onclose = null;
      this.ws.onmessage = null;
      this.ws.onerror = null;
      try {
        this.ws.close();
      } catch {
        /* already closed */
      }
    }
    this.ws = null;
  }

  private async connect() {
    if (!this.running) return;
    setGatewayStatus(this.attempts === 0 ? 'connecting' : 'reconnecting');
    const token = tokens.accessToken ?? (await tokens.refresh().catch(() => null));
    if (!token) {
      // Either signed out (the session layer reacts) or offline: try again later.
      if (await tokens.hasStoredSession()) this.scheduleRetry();
      return;
    }
    const ws = new WebSocket(GATEWAY_URL);
    this.ws = ws;
    ws.onmessage = (ev) => this.onFrame(JSON.parse(String(ev.data)) as ServerFrame, token);
    ws.onclose = (ev) => {
      this.cleanup();
      // 4001: the token was rejected. Refresh it before reconnecting.
      if (ev.code === 4001 || ev.code === 4004) void tokens.refresh().catch(() => null);
      this.scheduleRetry();
    };
    ws.onerror = () => {
      /* onclose follows */
    };
  }

  private scheduleRetry() {
    if (!this.running || this.retryTimer) return;
    this.attempts++;
    setGatewayStatus(this.attempts > 3 ? 'offline' : 'reconnecting');
    // 1s, 2s, 4s ... capped at 30s, with jitter so a server restart isn't stampeded.
    const base = Math.min(30_000, 1000 * 2 ** Math.min(this.attempts - 1, 5));
    const delay = base / 2 + Math.random() * (base / 2);
    this.retryTimer = setTimeout(() => {
      this.retryTimer = null;
      void this.connect();
    }, delay);
  }

  private onFrame(f: ServerFrame, token: string) {
    switch (f.op) {
      case 'hello':
        this.send({ op: 'identify', d: { token, client: { platform: Platform.OS, version: APP_VERSION }, active: this.appState === 'active' } });
        this.acked = true;
        this.heartbeat = setInterval(() => {
          if (!this.acked) {
            // The connection is silently dead (common on mobile networks).
            this.ws?.close();
            return;
          }
          this.acked = false;
          this.send({ op: 'heartbeat', d: { seq: 0 } });
        }, f.d.heartbeatInterval);
        break;
      case 'heartbeat_ack':
        this.acked = true;
        break;
      case 'ready':
        this.attempts = 0;
        applyReady(f.d);
        setGatewayStatus('connected');
        break;
      case 'dispatch':
        applyDispatch(f.t, f.d);
        break;
      case 'invalid_session':
        this.cleanup();
        void tokens.refresh().then((t) => (t ? this.scheduleRetry() : undefined));
        break;
      case 'reconnect':
        this.cleanup();
        this.scheduleRetry();
        break;
    }
  }
}

export const gateway = new Gateway();
