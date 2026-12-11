import * as Notifications from 'expo-notifications';
import { router } from 'expo-router';
import { useEffect } from 'react';

const ALLOWED = /^\/(channel|voice)\/\d{1,20}(\?message=\d{1,20})?$|^\/(activity|requests|messages)$/;

function open(response: Notifications.NotificationResponse | null) {
  const url = (response?.notification.request.content.data as { url?: unknown } | undefined)?.url;
  // Only follow links OMNI itself produces.
  if (typeof url === 'string' && ALLOWED.test(url)) router.push(url as never);
}

/** Opens the right screen when someone taps a notification, including the one that launched the app. */
export function useNotificationRouting() {
  useEffect(() => {
    const last = Notifications.getLastNotificationResponse();
    if (last) {
      open(last);
      Notifications.clearLastNotificationResponse();
    }
    const sub = Notifications.addNotificationResponseReceivedListener(open);
    return () => sub.remove();
  }, []);
}
