# 0085: A push device follows its session, and the push core checks receipts

The `push` capability sends notifications to the phones of `apps/mobile` (issue [#438](https://github.com/mimukit/saasaloy/issues/438), plan [0137](../plans/0137-plan-mobile-app-modules-2026-12-11.md)). The plan settled that push takes providers, that the core owns a `push_devices` table, that a token belongs to the user who signed in last, and that a sign-out deletes the row. This record holds what the build had to decide to make those rules true.

**1. A device row hangs on the session it was registered with.** `push_devices.session_id` references `sessions.id` with `onDelete: "cascade"`. A sign-out, a revoked session, a ban and a deleted account all delete the row in the database, whatever the app does. The app deletes the row too, because that also covers the phone that cannot reach the sign-out route.

**2. `DELETE /push/devices/:id` takes no session.** The id is a random UUID that only the phone's app knows, and all it can do is stop pushes to that phone. The phone makes it, one for each sign-in, and saves it before it registers. An id that the api made would be lost with a lost answer, and the row would then outlive an offline sign-out. A phone that signs out with no network has no session left when it comes back, so a route that asked for one could never finish that sign-out. The app keeps the id on a pending list and tries again at each launch and each return to the app. The id changes with the sign-in, so a late delete never removes the row of the next sign-in.

**3. A job names the user, never a token.** `sendPush` queues the user id, and the job reads the phones when it runs. A phone that signed out or changed hands while the message waited gets nothing.

**4. A push at the vendor cannot be recalled, so its life is short and it names its reader.** The core sets a time to live of 4 hours. The push carries `recipientId`, and the app hides a push, and ignores a tap, when that user is not the one signed in.

**5. The core owns the receipt check.** A provider may implement `receipts(env, ids)`. After a send, the core queues one `push.receipts` job with a 15 minute delay, and that job deletes the rows the vendor reports as `unregistered`. A phone that registered again after the send keeps its row.

## Status

accepted.

## Considered Options

- **`push-expo` ships the receipt job.** The plan said so. Rejected, because a provider is one runtime file, and the rule for a provider that needs more is to fix the contract. The next vendor with receipts now implements one method.
- **A cron schedule and a table of ticket ids.** Rejected. It needs a second table, and a project that sends nothing would still wake its database every few minutes. A delayed queue message holds the same ids. Its cost is one more message for each send that has a receipt.
- **Stop pushes when the session expires.** Rejected. A client session lasts days, and a push exists for people who have not opened the app. The row goes when the session row goes, which happens when the phone next opens the app with an expired session.
- **Only the app deletes the row, as the plan's column list implies.** Rejected. A revoked session or a ban would then leave a phone that still shows the account's notifications.
- **Require the session on the delete route.** Rejected for the reason in point 2.
- **Queue a job for every notification.** Rejected. Most users of a web app have no phone registered, and each job costs about three of the 10,000 daily operations of the Workers Free plan. `sendPush` asks the database first.

## Consequences

- **A phone that signs out with no network can still show pushes until the app next opens with a network.** Nothing on the api knows about that sign-out before then.
- **A push that the vendor accepted before a sign-out can still arrive**, for up to 4 hours, when the phone was offline. The app cannot hide it while it is in the background.
- **`push` depends on `queue`**, so every project with push picks a queue provider. Under `queue-memory` the delay is not kept, so the receipt check runs at once and finds nothing. Use `queue-cloudflare` in production.
- **A retry can show a push twice on iOS.** Android replaces the first one through the message tag.

## References

Expo: [sending notifications](https://docs.expo.dev/push-notifications/sending-notifications/), read on 2026-12-26. Code: `modules/push/files/db/schema/push-devices.ts`, `modules/push/files/db/repositories/push-devices.ts`, `modules/push/files/api/lib/push-delivery.ts`, `modules/push/files/mobile/push-registrar.ts`, `modules/push-expo/files/expo.ts`. Related: [ADR 0033](0033-adr-transient-state-capabilities-take-providers-2026-09-08.md), [ADR 0037](0037-adr-an-alternate-implementation-that-adds-one-file-is-a-provider-2026-09-08.md).
