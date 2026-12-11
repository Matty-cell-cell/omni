import Constants from 'expo-constants';
import { Platform } from 'react-native';

/**
 * Where the OMNI server lives. Set EXPO_PUBLIC_API_URL for builds. In development the app
 * talks to port 4000 on the machine running the bundler, so phones on the same network work.
 */
function resolveApiUrl(): string {
  const fromEnv = process.env.EXPO_PUBLIC_API_URL;
  if (fromEnv) return fromEnv.replace(/\/$/, '');
  const extra = (Constants.expoConfig?.extra as { apiUrl?: unknown } | undefined)?.apiUrl;
  if (typeof extra === 'string' && extra) return extra.replace(/\/$/, '');
  if (Platform.OS === 'web' && typeof window !== 'undefined') {
    return `${window.location.protocol}//${window.location.hostname}:4000`;
  }
  const host = Constants.expoConfig?.hostUri?.split(':')[0];
  return `http://${host ?? 'localhost'}:4000`;
}

export const API_URL = resolveApiUrl();
export const GATEWAY_URL = `${API_URL.replace(/^http/, 'ws')}/gateway`;
export const APP_VERSION = Constants.expoConfig?.version ?? '0.0.0';

/** Where invite and other share links point. The web app, if one is hosted; otherwise the app's own link scheme. */
export const WEB_URL: string = (() => {
  const fromEnv = process.env.EXPO_PUBLIC_WEB_URL;
  if (fromEnv) return fromEnv.replace(/\/$/, '');
  if (Platform.OS === 'web' && typeof window !== 'undefined') return window.location.origin;
  return 'omni:/';
})();

export function inviteLink(code: string): string {
  return `${WEB_URL}/invite/${code}`;
}
