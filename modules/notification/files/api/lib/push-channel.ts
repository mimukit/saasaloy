import { sendPush } from "./send-push";
import type { NotificationChannel } from "./notify";

/**
 * The `push` module's half of `notify`: queue a push of the notification that was written. In
 * the mobile app's own screens a tap opens `url`, the Notifications tab, which marks this one
 * read. `href` is a path of `apps/app`, for a mobile app that shows `apps/app` in a WebView.
 */
export function pushChannel(): NotificationChannel {
  return async (db, notification) => {
    await sendPush(db, {
      ...(notification.body === null ? {} : { body: notification.body }),
      data: {
        notificationId: notification.id,
        ...(notification.href === null ? {} : { href: notification.href }),
      },
      id: notification.id,
      title: notification.title,
      url: `/notifications?open=${encodeURIComponent(notification.id)}`,
      userId: notification.userId,
    });
  };
}
