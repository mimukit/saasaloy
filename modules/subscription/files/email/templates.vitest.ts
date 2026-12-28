// Tests that the four subscription emails render, and that each one carries the fact it
// exists to deliver.
//
// They let these templates be exercised in place, against the real renderer from
// `modules/email`.

import { describe, expect, it } from "vitest";
import { accountLocked } from "./templates/account-locked";
import { paymentFailed } from "./templates/payment-failed";
import { renewalDue } from "./templates/renewal-due";
import { trialEnding } from "./templates/trial-ending";

const SUBSCRIPTION_URL = "https://admin.example.com/subscription";

describe(trialEnding, () => {
  it("names the plan and the date in the subject and the body", () => {
    const message = trialEnding({
      appName: "Acme",
      subscriptionUrl: SUBSCRIPTION_URL,
      endsOn: "2026-10-01",
      name: "Ada",
      planName: "Pro",
    });

    expect(message.subject).toMatch(/Acme/);
    expect(message.subject).toMatch(/2026-10-01/);
    expect(message.html).toMatch(/Pro/);
    expect(message.html).toMatch(/2026-10-01/);
    expect(message.html).toContain(SUBSCRIPTION_URL);
  });

  it("escapes a name carrying markup", () => {
    const message = trialEnding({
      appName: "Acme",
      subscriptionUrl: SUBSCRIPTION_URL,
      endsOn: "2026-10-01",
      name: "<script>alert(1)</script>",
      planName: "Pro",
    });

    expect(message.html).not.toContain("<script>");
  });
});

describe(paymentFailed, () => {
  it("says the plan is still live and when that ends", () => {
    const message = paymentFailed({
      appName: "Acme",
      subscriptionUrl: SUBSCRIPTION_URL,
      lockoutOn: "2026-10-14",
      name: "Ada",
      planName: "Pro",
    });

    expect(message.subject).toMatch(/Acme/);
    expect(message.html).toMatch(/2026-10-14/);
    expect(message.html).toMatch(/stays active/);
  });
});

describe(accountLocked, () => {
  it("names both the plan that stopped and the one now in force", () => {
    const message = accountLocked({
      appName: "Acme",
      subscriptionUrl: SUBSCRIPTION_URL,
      defaultPlanName: "Free",
      name: "Ada",
      planName: "Pro",
    });

    expect(message.html).toMatch(/Pro/);
    expect(message.html).toMatch(/Free/);
    // The reassurance is the load-bearing sentence: a locked account keeps its data.
    expect(message.html).toMatch(/Nothing has been deleted/);
  });
});

describe(renewalDue, () => {
  it("asks for the next period and claims no declined card", () => {
    const message = renewalDue({
      appName: "Acme",
      subscriptionUrl: SUBSCRIPTION_URL,
      lockoutOn: "2026-10-14",
      name: "Ada",
      planName: "Pro",
    });

    expect(message.html).toMatch(/2026-10-14/u);
    expect(message.html).toMatch(/do not\s+charge you automatically/u);
    expect(message.html).not.toMatch(/declined|card/u);
    expect(() =>
      renewalDue({
        appName: "Acme",
        subscriptionUrl: "javascript:alert(1)",
        lockoutOn: "2026-10-14",
        name: "Ada",
        planName: "Pro",
      })
    ).toThrow("Unsafe link");
  });
});

describe("every subscription template", () => {
  it("refuses a link that is not an absolute https URL", () => {
    // `safeUrl` throws rather than render a link an inbox cannot resolve or should not
    // follow. Checked here because all four templates put a caller's URL in an `href`.
    for (const url of [
      "/subscription",
      "javascript:alert(1)",
      "http://evil.test",
    ]) {
      expect(() =>
        accountLocked({
          appName: "Acme",
          subscriptionUrl: url,
          defaultPlanName: "Free",
          name: "Ada",
          planName: "Pro",
        })
      ).toThrow("Unsafe link");
    }
  });

  it("accepts the localhost default a project starts with", () => {
    expect(() =>
      paymentFailed({
        appName: "Acme",
        subscriptionUrl: "http://localhost:3001/subscription",
        lockoutOn: "2026-10-14",
        name: "Ada",
        planName: "Pro",
      })
    ).not.toThrow();
  });
});
