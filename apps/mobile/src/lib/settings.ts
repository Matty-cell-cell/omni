import type { UserSettings } from '@omni/shared';
import { api, errorMessage } from './api';
import { applyDispatch, useStore } from './store';
import { toast } from '@/ui/overlays';

/**
 * Saves settings optimistically: the change shows at once, and is undone with a message
 * if the server refuses it. The server echoes SETTINGS_UPDATE to every signed-in device.
 */
export async function saveSettings(patch: Partial<UserSettings>): Promise<boolean> {
  const before = useStore.getState().settings;
  if (before) applyDispatch('SETTINGS_UPDATE', { ...before, ...patch, quietHours: { ...before.quietHours, ...(patch.quietHours ?? {}) } });
  try {
    const next = await api<UserSettings>('PATCH', '/users/@me/settings', patch);
    applyDispatch('SETTINGS_UPDATE', next);
    return true;
  } catch (e) {
    if (before) applyDispatch('SETTINGS_UPDATE', before);
    toast(errorMessage(e), 'error');
    return false;
  }
}

export function useSettings(): UserSettings | null {
  return useStore((s) => s.settings);
}

export const FONT_SCALES = [
  { value: '0.85', label: 'S' },
  { value: '1', label: 'M' },
  { value: '1.15', label: 'L' },
  { value: '1.3', label: 'XL' },
  { value: '1.4', label: 'XXL' },
];

export function nearestScale(v: number) {
  return FONT_SCALES.reduce((best, s) => (Math.abs(Number(s.value) - v) < Math.abs(Number(best.value) - v) ? s : best)).value;
}
