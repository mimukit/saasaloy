import { sendPush } from "./send-push";
import type { NotificationChannel } from "./notify";

/**
 * The `push` module's half of `notify`: queue a push of the notification that was written. A
 * tap opens the Notifications tab, which marks this one read. The row's `href` stays out of
 * it, because it is a path of `apps/app`.
 */
export function pushChannel(): NotificationChannel {
  return async (db, notification) => {
    await sendPush(db, {
      ...(notification.body === null ? {} : { body: notification.body }),
      id: notification.id,
      title: notification.title,
      url: `/notifications?open=${encodeURIComponent(notification.id)}`,
      userId: notification.userId,
    });
  };
}
