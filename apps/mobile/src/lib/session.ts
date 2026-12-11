import * as Device from 'expo-device';
import { Platform } from 'react-native';
import { create } from 'zustand';
import type { AuthResponse } from '@omni/shared';
import { ApiError, api, tokens } from './api';
import { gateway } from './gateway';
import { queryClient } from './queryClient';
import { resetStore } from './store';

type Status = 'loading' | 'signedOut' | 'signedIn';

export const useSession = create<{ status: Status }>(() => ({ status: 'loading' }));

let started = false;

/** Restores a saved session on launch. Offline at launch still counts as signed in. */
export async function bootstrapSession() {
  if (started) return;
  started = true;
  tokens.onChange((signedIn) => {
    if (!signedIn && useSession.getState().status === 'signedIn') void finishSignOut();
  });
  if (!(await tokens.hasStoredSession())) {
    useSession.setState({ status: 'signedOut' });
    return;
  }
  try {
    const t = await tokens.refresh();
    if (!t) {
      useSession.setState({ status: 'signedOut' });
      return;
    }
  } catch (e) {
    // Network trouble: keep the session and let the gateway retry.
    if (!(e instanceof ApiError)) throw e;
  }
  useSession.setState({ status: 'signedIn' });
  gateway.start();
}

export async function signIn(res: AuthResponse) {
  await tokens.setSession(res);
  useSession.setState({ status: 'signedIn' });
  gateway.start();
}

async function finishSignOut() {
  gateway.stop();
  resetStore();
  queryClient.clear();
  useSession.setState({ status: 'signedOut' });
}

export async function signOut() {
  try {
    const { unregisterPush } = await import('./push');
    await unregisterPush();
  } catch {
    /* best effort */
  }
  try {
    await api('POST', '/auth/logout');
  } catch {
    /* the session may already be gone */
  }
  await tokens.clear();
  await finishSignOut();
}

export function deviceName(): string {
  if (Platform.OS === 'web') {
    const ua = typeof navigator !== 'undefined' ? navigator.userAgent : '';
    const browser = /Firefox\//.test(ua) ? 'Firefox' : /Edg\//.test(ua) ? 'Edge' : /Chrome\//.test(ua) ? 'Chrome' : /Safari\//.test(ua) ? 'Safari' : 'Browser';
    return `${browser} on the web`;
  }
  return Device.modelName ?? (Platform.OS === 'ios' ? 'iPhone' : 'Android phone');
}
