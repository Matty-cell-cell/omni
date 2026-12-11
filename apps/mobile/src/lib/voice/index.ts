import {
  ConnectionQuality,
  DisconnectReason,
  type LocalTrackPublication,
  type Participant,
  type RemoteParticipant,
  Room,
  RoomEvent,
  Track,
  type TrackPublication,
} from 'livekit-client';
import { create } from 'zustand';
import type { DispatchEvents, Id } from '@omni/shared';
import { api, errorMessage } from '../api';
import { gateway } from '../gateway';
import { localPrefs } from '../storage';
import { onDispatch, useStore } from '../store';
import { SCREEN_SHARE_SUPPORTED, setupVoice, startAudio, stopAudio } from './setup';

export { SCREEN_SHARE_SUPPORTED };
export { listAudioOutputs, pickAudioOutput, selectAudioOutput } from './setup';

export type VoiceStatus = 'idle' | 'connecting' | 'connected' | 'reconnecting';

export interface VoiceParticipant {
  userId: Id;
  speaking: boolean;
  quality: 'excellent' | 'good' | 'poor' | 'lost' | 'unknown';
  camera: Track | null;
  screen: Track | null;
  micMuted: boolean;
}

interface VoiceState {
  status: VoiceStatus;
  channelId: Id | null;
  error: string | null;
  muted: boolean;
  deafened: boolean;
  camera: boolean;
  screen: boolean;
  canSpeak: boolean;
  canVideo: boolean;
  frontCamera: boolean;
  /** Everyone in the room, including the person. Keyed by user id. */
  participants: Record<Id, VoiceParticipant>;
  /** 0..2, per user, remembered across sessions on this device. */
  volumes: Record<Id, number>;
}

export const useVoice = create<VoiceState>(() => ({
  status: 'idle',
  channelId: null,
  error: null,
  muted: false,
  deafened: false,
  camera: false,
  screen: false,
  canSpeak: true,
  canVideo: true,
  frontCamera: true,
  participants: {},
  volumes: {},
}));

const set = useVoice.setState;
const get = useVoice.getState;

let room: Room | null = null;
/** Increments on every join/leave so late results from an earlier attempt are ignored. */
let attempt = 0;

void localPrefs.get('voiceVolumes').then((raw) => {
  if (!raw) return;
  try {
    set({ volumes: JSON.parse(raw) as Record<Id, number> });
  } catch {
    /* ignore a corrupt value */
  }
});

function qualityName(q: ConnectionQuality): VoiceParticipant['quality'] {
  switch (q) {
    case ConnectionQuality.Excellent:
      return 'excellent';
    case ConnectionQuality.Good:
      return 'good';
    case ConnectionQuality.Poor:
      return 'poor';
    case ConnectionQuality.Lost:
      return 'lost';
    default:
      return 'unknown';
  }
}

function trackOf(p: Participant, source: Track.Source): Track | null {
  const pub: TrackPublication | undefined = p.getTrackPublication(source);
  if (!pub || pub.isMuted) return null;
  return pub.track ?? null;
}

function snapshot(p: Participant): VoiceParticipant {
  const mic = p.getTrackPublication(Track.Source.Microphone);
  return {
    userId: p.identity,
    speaking: p.isSpeaking,
    quality: qualityName(p.connectionQuality),
    camera: trackOf(p, Track.Source.Camera),
    screen: trackOf(p, Track.Source.ScreenShare),
    micMuted: !mic || mic.isMuted,
  };
}

function refresh() {
  if (!room) return;
  const participants: Record<Id, VoiceParticipant> = {};
  participants[room.localParticipant.identity] = snapshot(room.localParticipant);
  for (const p of room.remoteParticipants.values()) participants[p.identity] = snapshot(p);
  set({ participants });
}

function applyVolume(p: RemoteParticipant) {
  const { volumes, deafened } = get();
  const v = deafened ? 0 : (volumes[p.identity] ?? 1);
  p.setVolume(v);
}

function reportState() {
  const s = get();
  gateway.send({ op: 'voice_state', d: { selfMute: s.muted || s.deafened, selfDeaf: s.deafened, video: s.camera, screen: s.screen } });
}

function wire(r: Room, mine: number) {
  const live = () => mine === attempt && room === r;
  r.on(RoomEvent.ParticipantConnected, (p) => {
    if (!live()) return;
    applyVolume(p);
    refresh();
  })
    .on(RoomEvent.ParticipantDisconnected, () => live() && refresh())
    .on(RoomEvent.TrackSubscribed, (_t, _pub, p) => {
      if (!live()) return;
      applyVolume(p);
      refresh();
    })
    .on(RoomEvent.TrackUnsubscribed, () => live() && refresh())
    .on(RoomEvent.TrackMuted, () => live() && refresh())
    .on(RoomEvent.TrackUnmuted, () => live() && refresh())
    .on(RoomEvent.LocalTrackPublished, () => live() && refresh())
    .on(RoomEvent.LocalTrackUnpublished, () => live() && refresh())
    .on(RoomEvent.ActiveSpeakersChanged, () => live() && refresh())
    .on(RoomEvent.ConnectionQualityChanged, () => live() && refresh())
    .on(RoomEvent.Reconnecting, () => live() && set({ status: 'reconnecting' }))
    .on(RoomEvent.SignalReconnecting, () => live() && set({ status: 'reconnecting' }))
    .on(RoomEvent.Reconnected, () => {
      if (!live()) return;
      set({ status: 'connected', error: null });
      reportState();
      refresh();
    })
    .on(RoomEvent.Disconnected, (reason?: DisconnectReason) => {
      if (!live()) return;
      const message =
        reason === DisconnectReason.PARTICIPANT_REMOVED
          ? 'You were disconnected from voice.'
          : reason === DisconnectReason.DUPLICATE_IDENTITY
            ? 'You joined voice on another device.'
            : reason === DisconnectReason.ROOM_DELETED
              ? 'The call ended.'
              : reason === DisconnectReason.CLIENT_INITIATED
                ? null
                : 'Voice connection lost.';
      void teardown(message);
    })
    .on(RoomEvent.MediaDevicesError, (e: Error) => live() && set({ error: deviceError(e) }));
}

function deviceError(e: unknown): string {
  const name = (e as { name?: string })?.name;
  if (name === 'NotAllowedError' || name === 'PermissionDeniedError') return 'OMNI doesn’t have permission to use your microphone or camera. You can allow it in your device settings.';
  if (name === 'NotFoundError') return 'No microphone or camera was found.';
  if (name === 'NotReadableError') return 'Another app is using your microphone or camera.';
  return errorMessage(e);
}

async function teardown(error: string | null) {
  const r = room;
  room = null;
  set({ status: 'idle', channelId: null, participants: {}, camera: false, screen: false, error });
  if (r) {
    r.removeAllListeners();
    await r.disconnect().catch(() => {});
  }
  await stopAudio().catch(() => {});
}

/** Joins a voice channel or private call. Leaves any current one first. */
export async function joinVoice(channelId: Id, opts: { ring?: boolean } = {}) {
  if (get().channelId === channelId && get().status !== 'idle') return;
  const mine = ++attempt;
  if (room) await teardown(null);
  setupVoice();
  set({ status: 'connecting', channelId, error: null, participants: {} });
  try {
    type Grant = { url: string; token: string; canSpeak: boolean; canVideo: boolean };
    // Starting a call in a conversation also rings the other people.
    const grant = opts.ring ? await api<Grant>('POST', `/channels/${channelId}/call`) : await api<Grant>('POST', '/voice/join', { channelId });
    if (mine !== attempt) return;
    await startAudio();
    const r = new Room({ adaptiveStream: true, dynacast: true, audioCaptureDefaults: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
    room = r;
    wire(r, mine);
    await r.connect(grant.url, grant.token, { autoSubscribe: true });
    if (mine !== attempt) {
      await r.disconnect();
      return;
    }
    set({ status: 'connected', canSpeak: grant.canSpeak, canVideo: grant.canVideo });
    const { muted } = get();
    if (grant.canSpeak && !muted) {
      try {
        await r.localParticipant.setMicrophoneEnabled(true);
      } catch (e) {
        set({ muted: true, error: deviceError(e) });
      }
    }
    for (const p of r.remoteParticipants.values()) applyVolume(p);
    reportState();
    refresh();
  } catch (e) {
    if (mine !== attempt) return;
    await teardown(errorMessage(e));
  }
}

export async function leaveVoice() {
  attempt++;
  const had = get().channelId;
  await teardown(null);
  if (had) await api('POST', '/voice/leave').catch(() => {});
}

export async function toggleMute() {
  const s = get();
  const next = !(s.muted || s.deafened);
  // Unmuting while deafened also undeafens, as people expect.
  set({ muted: next, deafened: next ? s.deafened : false });
  if (!next && s.deafened) for (const p of room?.remoteParticipants.values() ?? []) applyVolume(p);
  if (room && s.canSpeak) {
    try {
      await room.localParticipant.setMicrophoneEnabled(!next);
    } catch (e) {
      set({ muted: true, error: deviceError(e) });
    }
  }
  reportState();
  refresh();
}

export async function toggleDeafen() {
  const s = get();
  const deafened = !s.deafened;
  set({ deafened, muted: deafened ? s.muted : s.muted });
  for (const p of room?.remoteParticipants.values() ?? []) applyVolume(p);
  if (room && s.canSpeak && !s.muted) {
    await room.localParticipant.setMicrophoneEnabled(!deafened).catch(() => {});
  }
  reportState();
  refresh();
}

export async function toggleCamera() {
  if (!room) return;
  const next = !get().camera;
  try {
    await room.localParticipant.setCameraEnabled(next, { facingMode: get().frontCamera ? 'user' : 'environment' });
    set({ camera: next, error: null });
  } catch (e) {
    set({ camera: false, error: deviceError(e) });
  }
  reportState();
  refresh();
}

export async function flipCamera() {
  if (!room || !get().camera) return;
  const front = !get().frontCamera;
  set({ frontCamera: front });
  const pub = room.localParticipant.getTrackPublication(Track.Source.Camera) as LocalTrackPublication | undefined;
  const track = pub?.track as unknown as { restartTrack?: (o: unknown) => Promise<void> } | undefined;
  await track?.restartTrack?.({ facingMode: front ? 'user' : 'environment' }).catch(() => {});
  refresh();
}

export async function toggleScreen() {
  if (!room || !SCREEN_SHARE_SUPPORTED) return;
  const next = !get().screen;
  try {
    await room.localParticipant.setScreenShareEnabled(next, { audio: false });
    set({ screen: next, error: null });
  } catch (e) {
    // Cancelling the browser's picker is not an error worth showing.
    if ((e as { name?: string })?.name !== 'NotAllowedError') set({ error: deviceError(e) });
    set({ screen: false });
  }
  reportState();
  refresh();
}

export function setUserVolume(userId: Id, volume: number) {
  const volumes = { ...get().volumes, [userId]: Math.max(0, Math.min(2, volume)) };
  set({ volumes });
  void localPrefs.set('voiceVolumes', JSON.stringify(volumes));
  const p = room?.remoteParticipants.get(userId);
  if (p) applyVolume(p);
}

export function clearVoiceError() {
  set({ error: null });
}

// A moderator moved the person out, or the person joined voice elsewhere.
onDispatch((t, d) => {
  if (t === 'VOICE_DISCONNECT') {
    const { channelId, reason } = d as DispatchEvents['VOICE_DISCONNECT'];
    if (get().channelId === channelId) {
      attempt++;
      void teardown(reason || 'You were disconnected from voice.');
    }
  }
  if (t === 'VOICE_STATE_UPDATE') {
    const v = d as DispatchEvents['VOICE_STATE_UPDATE'];
    // Server mute takes away the microphone; reflect it locally.
    if (v.userId === useStore.getState().me?.id && v.channelId === get().channelId && v.serverMute && room) {
      void room.localParticipant.setMicrophoneEnabled(false).catch(() => {});
    }
  }
  if (t === 'SERVER_DELETE') {
    const { id } = d as DispatchEvents['SERVER_DELETE'];
    const ch = get().channelId ? useStore.getState().channels[get().channelId!] : null;
    if (ch?.serverId === id || (get().channelId && !useStore.getState().channels[get().channelId!])) {
      attempt++;
      void teardown(null);
    }
  }
});

/** Leaves voice when signing out. */
export function resetVoice() {
  attempt++;
  void teardown(null);
}
