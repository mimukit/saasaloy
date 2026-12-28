import { pickSessionOwner } from "./session-owner-rule";
import { mobileSessionOwners } from "./session-owners.generated";

export type { OwnerLink, SessionOwner } from "./session-owner-rule";

/** The module that owns the session, or `null` while the app signs people in itself. */
export const SESSION_OWNER = pickSessionOwner(mobileSessionOwners);
