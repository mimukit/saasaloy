import { html, layout, safeUrl } from "../render";
import type { EmailTemplate } from "../provider";

// Sent once when the period of a plan with `renewal: "payment"` ends unpaid. It is not the
// payment-failed notice: nothing was charged here and no card was declined.

export interface RenewalDueProps {
  /** Display name of the person receiving this. Escaped by the `html` tag. */
  name: string;
  appName: string;
  /** The plan still in force while the grace period runs. */
  planName: string;
  /** When the grace period ends, already formatted by the caller. */
  lockoutOn: string;
  /** Absolute `https:` URL of the subscription page, where the renewal is paid. */
  subscriptionUrl: string;
}

export const renewalDue: EmailTemplate<RenewalDueProps> = ({
  name,
  appName,
  planName,
  lockoutOn,
  subscriptionUrl,
}) => {
  const href = safeUrl(subscriptionUrl);

  return {
    subject: `Your ${appName} subscription is due for renewal`,
    html: layout({
      content: html`
        <h1 style="font-size:22px;line-height:1.3;margin:0 0 16px;">
          Your subscription period has ended.
        </h1>
        <p style="margin:0 0 24px;">
          Hi ${name}, the period you paid for on ${planName} is over. We do not
          charge you automatically, so please pay for the next one.
        </p>
        <p style="margin:0 0 24px;">
          ${planName} stays active until ${lockoutOn}. Without a payment by
          then, the account drops to the free plan.
        </p>
        <p style="margin:0 0 24px;">
          <a
            href="${href}"
            style="display:inline-block;padding:12px 20px;border-radius:6px;background-color:#1f2933;color:#ffffff;text-decoration:none;font-weight:600;"
            >Renew your subscription</a
          >
        </p>
      `,
      footer: html`You're receiving this because you have a paid ${appName}
      subscription.`,
      preheader: `${planName} stays active until ${lockoutOn}.`,
      title: `Your ${appName} subscription is due for renewal`,
    }),
  };
};
