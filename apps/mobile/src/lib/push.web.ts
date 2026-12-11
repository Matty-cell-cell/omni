/** The web build doesn't use push notifications; the open tab shows activity live. */
export type PushAvailability = { ok: true } | { ok: false; reason: string };

export function pushAvailability(): PushAvailability {
  return { ok: false, reason: 'Push notifications are available in the phone apps. In the browser, OMNI shows activity while the tab is open.' };
}

export async function registerPush(): Promise<PushAvailability> {
  return pushAvailability();
}

export async function unregisterPush() {}
