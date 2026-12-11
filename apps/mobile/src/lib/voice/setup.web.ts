/** Web: the browser already provides WebRTC. */
export function setupVoice() {}
export async function startAudio() {}
export async function stopAudio() {}
export const SCREEN_SHARE_SUPPORTED = typeof navigator !== 'undefined' && !!navigator.mediaDevices && 'getDisplayMedia' in navigator.mediaDevices;
export async function pickAudioOutput(): Promise<boolean> {
  return false;
}
export async function listAudioOutputs(): Promise<string[]> {
  return [];
}
export async function selectAudioOutput(_id: string) {}
