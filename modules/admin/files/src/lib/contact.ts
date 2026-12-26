// A customer who signs up by phone gets a placeholder email, `<digits>@phone.invalid`,
// because Better Auth needs an email on every account. An admin should never read that
// placeholder as a real address, so a screen names the account by its phone instead.
//
// Pure, and it imports nothing: `admin` can be installed without `auth-phone`, so the
// `.invalid` rule lives here and not in an import from it. `admin` writes this file twice,
// to `apps/admin/src/lib` for the screens and to `apps/api/src/lib` for the palette's user
// search, because the api cannot import from the admin app. Change both copies together.
//
// The copy in `apps/admin` is written once: `saasaloy update` keeps a file that is there, so
// a project may add its own naming helpers to it. Keep `contactOf` and `placeholderPhone`.

const PHONE_PLACEHOLDER = /^(\d+)@phone\.invalid$/;

/** The phone behind a placeholder email, as `+<digits>`, or `null` for a real email. */
export function placeholderPhone(email: string): string | null {
  const match = PHONE_PLACEHOLDER.exec(email);
  return match?.[1] === undefined ? null : `+${match[1]}`;
}

/** The email when it is real, or the phone when the account signed up by phone. */
export function contactOf(email: string): string {
  return placeholderPhone(email) ?? email;
}
