import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';
import { compareIds, type Attachment, type Id, type Message } from '@omni/shared';
import { ApiError, api, errorMessage, get, upload, type LocalFile } from '@/lib/api';
import { addPending, prependChannelMessages, setChannelMessages, setReadState, updatePending, upsertLocalMessage, useStore, type PendingMessage } from '@/lib/store';

const PAGE = 50;

/** Loads a channel's history into the shared cache and keeps it fresh after reconnects. */
export function useChannelMessages(channelId: Id) {
  const cache = useStore((s) => s.messages[channelId]);
  const gatewayStatus = useStore((s) => s.gateway);
  const [error, setError] = useState<string | null>(null);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const loading = useRef(false);

  const loadLatest = useCallback(async () => {
    if (loading.current) return;
    loading.current = true;
    setError(null);
    try {
      const list = await get<Message[]>(`/channels/${channelId}/messages`, { limit: PAGE });
      setChannelMessages(channelId, list.slice().reverse(), list.length === PAGE);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      loading.current = false;
    }
  }, [channelId]);

  useEffect(() => {
    if (!cache || cache.stale) void loadLatest();
    // Refetch once the connection is back after a gap.
  }, [channelId, cache?.stale, gatewayStatus === 'connected']); // eslint-disable-line react-hooks/exhaustive-deps

  const loadOlder = useCallback(async () => {
    const c = useStore.getState().messages[channelId];
    if (!c || !c.hasMore || loadingOlder || !c.items.length) return;
    setLoadingOlder(true);
    try {
      const list = await get<Message[]>(`/channels/${channelId}/messages`, { before: c.items[0]!.id, limit: PAGE });
      prependChannelMessages(channelId, list.slice().reverse(), list.length === PAGE);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setLoadingOlder(false);
    }
  }, [channelId, loadingOlder]);

  return { cache, error, loadingOlder, loadOlder, reload: loadLatest };
}

/** Marks the channel read up to its newest message while the screen is open and the app is in front. */
export function useAutoAck(channelId: Id, active: boolean) {
  const last = useStore((s) => s.channels[channelId]?.lastMessageId ?? null);
  const readId = useStore((s) => s.readStates[channelId]?.lastReadId ?? null);
  const mentions = useStore((s) => s.readStates[channelId]?.mentionCount ?? 0);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => {
    if (!active || !last) return;
    if (readId && compareIds(readId, last) >= 0 && !mentions) return;
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      if (AppState.currentState !== 'active') return;
      setReadState({ channelId, lastReadId: last, mentionCount: 0 });
      void api('POST', `/channels/${channelId}/ack`, { messageId: last }).catch(() => {});
    }, 400);
    return () => {
      if (timer.current) clearTimeout(timer.current);
    };
  }, [channelId, last, readId, mentions, active]);
}

/** Tells others you're typing, at most every 8 seconds. */
export function useTypingNotifier(channelId: Id) {
  const lastSent = useRef(0);
  return useCallback(() => {
    const now = Date.now();
    if (now - lastSent.current < 8000) return;
    lastSent.current = now;
    void api('POST', `/channels/${channelId}/typing`).catch(() => {});
  }, [channelId]);
}

export interface OutgoingFile extends LocalFile {
  spoiler?: boolean;
}

/** Files waiting to be retried, by nonce. Kept outside React so a retry works after leaving the screen. */
const retryFiles = new Map<string, { files: OutgoingFile[]; replyMention: boolean }>();
/** Upload progress by nonce, 0..1. */
export const uploadProgress = new Map<string, number>();

function nonce() {
  return `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`;
}

/**
 * Sends a message right away in the UI and confirms it with the server. On failure the
 * message stays with a "Couldn't send" state and can be retried or discarded.
 */
export async function sendMessage(channelId: Id, content: string, replyToId: Id | null, files: OutgoingFile[] = [], opts: { nonce?: string; replyMention?: boolean } = {}): Promise<void> {
  const existingNonce = opts.nonce;
  const replyMention = opts.replyMention ?? true;
  const n = existingNonce ?? nonce();
  if (!existingNonce) {
    const p: PendingMessage = { nonce: n, channelId, content, replyToId, createdAt: new Date().toISOString(), status: 'sending', attachmentNames: files.map((f) => f.name) };
    addPending(p);
  } else {
    updatePending(channelId, n, { status: 'sending', error: undefined });
  }
  retryFiles.set(n, { files, replyMention });
  try {
    const ids: Id[] = [];
    for (let i = 0; i < files.length; i++) {
      const f = files[i]!;
      const att = await upload<Attachment>('/attachments', f, f.spoiler ? { spoiler: 'true' } : {}, (fr) => {
        uploadProgress.set(n, (i + fr) / files.length);
      });
      ids.push(att.id);
    }
    const m = await api<Message>('POST', `/channels/${channelId}/messages`, { content, replyToId, replyMention: replyToId ? replyMention : undefined, attachmentIds: ids, nonce: n });
    retryFiles.delete(n);
    uploadProgress.delete(n);
    upsertLocalMessage(m);
    updatePending(channelId, n, null);
  } catch (e) {
    uploadProgress.delete(n);
    const msg = e instanceof ApiError && e.status === 429 ? e.message : errorMessage(e);
    updatePending(channelId, n, { status: 'failed', error: msg });
    throw e;
  }
}

export function retrySend(p: PendingMessage) {
  const saved = retryFiles.get(p.nonce);
  return sendMessage(p.channelId, p.content, p.replyToId, saved?.files ?? [], { nonce: p.nonce, replyMention: saved?.replyMention }).catch(() => {});
}

export function discardPending(p: PendingMessage) {
  retryFiles.delete(p.nonce);
  updatePending(p.channelId, p.nonce, null);
}
