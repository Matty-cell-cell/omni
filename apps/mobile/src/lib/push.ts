import Constants from 'expo-constants';
import * as Device from 'expo-device';
import * as Notifications from 'expo-notifications';
import { Platform } from 'react-native';
import { api } from './api';
import { secureStore } from './storage';

/**
 * Push notifications go through Expo's push service, which forwards to Apple and Google.
 * A build needs an EAS project id (and APNs/FCM credentials configured in EAS) for this to
 * work. Without them we say so plainly in Settings instead of pretending.
 */
export type PushAvailability = { ok: true } | { ok: false; reason: string };

Notifications.setNotificationHandler({
  // While the app is open, in-app indicators are enough: no banner or sound on top.
  handleNotification: async () => ({ shouldShowBanner: false, shouldShowList: true, shouldPlaySound: false, shouldSetBadge: false }),
});

function projectId(): string | null {
  const extra = Constants.expoConfig?.extra as { eas?: { projectId?: string } } | undefined;
  return extra?.eas?.projectId ?? (Constants as unknown as { easConfig?: { projectId?: string } }).easConfig?.projectId ?? null;
}

export function pushAvailability(): PushAvailability {
  if (!Device.isDevice) return { ok: false, reason: 'Push notifications need a real phone, not a simulator.' };
  if (!projectId()) return { ok: false, reason: 'This build of OMNI isn’t set up for push notifications yet (it needs an EAS project id).' };
  return { ok: true };
}

/** Asks for permission (once) and registers this device. Safe to call on every launch. */
export async function registerPush(): Promise<PushAvailability> {
  const avail = pushAvailability();
  if (!avail.ok) return avail;
  if (Platform.OS === 'android') {
    await Notifications.setNotificationChannelAsync('messages', {
      name: 'Messages',
      importance: Notifications.AndroidImportance.HIGH,
    });
    await Notifications.setNotificationChannelAsync('calls', {
      name: 'Calls',
      importance: Notifications.AndroidImportance.MAX,
    });
  }
  let { status } = await Notifications.getPermissionsAsync();
  if (status !== 'granted') status = (await Notifications.requestPermissionsAsync()).status;
  if (status !== 'granted') return { ok: false, reason: 'Notifications are turned off for OMNI in your phone’s settings.' };
  const token = (await Notifications.getExpoPushTokenAsync({ projectId: projectId()! })).data;
  await api('POST', '/users/@me/push-tokens', { token, platform: Platform.OS });
  await secureStore.set('pushToken', token);
  return { ok: true };
}

export async function unregisterPush() {
  const token = await secureStore.get('pushToken');
  if (!token) return;
  await api('DELETE', '/users/@me/push-tokens', { token }).catch(() => {});
  await secureStore.remove('pushToken');
}
