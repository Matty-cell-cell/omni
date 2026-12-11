import { AudioSession, registerGlobals } from '@livekit/react-native';

let registered = false;

/** Native: installs WebRTC globals for livekit-client and manages the phone's audio session. */
export function setupVoice() {
  if (registered) return;
  registered = true;
  registerGlobals();
}

export async function startAudio() {
  await AudioSession.startAudioSession();
}

export async function stopAudio() {
  await AudioSession.stopAudioSession();
}

/** Screen sharing from phones needs extra native work (an iOS broadcast extension, an Android foreground service). */
export const SCREEN_SHARE_SUPPORTED = false;

/** Lets the person choose speaker, earpiece or Bluetooth. Returns false where the system decides. */
export async function pickAudioOutput(): Promise<boolean> {
  const { Platform } = await import('react-native');
  if (Platform.OS === 'ios') {
    await AudioSession.showAudioRoutePicker();
    return true;
  }
  return false;
}

export async function listAudioOutputs(): Promise<string[]> {
  return AudioSession.getAudioOutputs();
}

export async function selectAudioOutput(id: string) {
  await AudioSession.selectAudioOutput(id);
}
