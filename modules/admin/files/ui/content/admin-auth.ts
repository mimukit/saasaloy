// The words of the admin sign-in screen (apps/admin/src/routes/login.tsx) that a project
// rewrites. This file is yours: `saasaloy add admin` wrote it once, and `saasaloy update`
// never changes it.
//
// The five shape rules in ./landing.ts's preamble apply here unchanged.

/** Copy for the admin sign-in screen. */
export const adminAuth = {
  errors: {
    // Shown for the code `BANNED_USER`, in place of better-auth's "contact support".
    banned: "This account is turned off. Ask a superadmin to turn it on again.",
  },
};
