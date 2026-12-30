// Correct providers that speak something other than JSON, for `email.vitest.ts`,
// `push.vitest.ts` and `sms.vitest.ts`: Mailgun takes a form, and many sms gateways take a query string. A suite
// that rejects one of these asks for a vendor's format, not for a rule of the contract.

import { EmailError } from "../../../../modules/email/files/src/provider.ts";
import type { EmailProvider } from "../../../../modules/email/files/src/provider.ts";
import { PushError } from "../../../../modules/push/files/src/provider.ts";
import type {
  PushProvider,
  PushTicket,
} from "../../../../modules/push/files/src/provider.ts";
import { SmsError } from "../../../../modules/sms/files/src/provider.ts";
import type { SmsProvider } from "../../../../modules/sms/files/src/provider.ts";

const VENDOR = "https://vendor.example.test/send";

type Failure = (message: string, cause?: unknown) => Error;

/** Send one request, refuse a redirect, and read the id. */
async function idFrom(
  request: () => Promise<Response>,
  failure: Failure
): Promise<string> {
  let response: Response;
  try {
    response = await request();
  } catch (error) {
    throw failure("no answer", error);
  }
  if (!response.ok) {
    throw failure(`HTTP ${String(response.status)}`);
  }
  const { id } = (await response.json()) as { id?: string };
  if (id === undefined) {
    throw failure("no id");
  }
  return id;
}

export function formEmail(): EmailProvider {
  const failure: Failure = (message, cause) =>
    new EmailError("provider_error", message, { cause });
  return {
    name: "form",
    async send(env, { from, html, replyTo = "", subject, to }) {
      if (env.KEY === undefined) {
        throw failure("KEY is not set");
      }
      const body = new URLSearchParams({
        from,
        "h:Reply-To": replyTo,
        html,
        subject,
      });
      for (const recipient of to) {
        body.append("to", recipient);
      }
      const messageId = await idFrom(
        () => fetch(VENDOR, { body, method: "POST", redirect: "manual" }),
        failure
      );
      return { messageId };
    },
  };
}

/** One GET for each number, in the national form a local gateway asks for. */
export function querySms(): SmsProvider {
  const failure: Failure = (message, cause) =>
    new SmsError("provider_error", message, { cause });
  return {
    name: "query",
    async send(env, { body, to }) {
      if (env.KEY === undefined) {
        throw failure("KEY is not set");
      }
      const ids: string[] = [];
      for (const recipient of to) {
        const query = new URLSearchParams({
          number: recipient.replace("+880", "0"),
          text: body,
        });
        ids.push(
          await idFrom(
            () =>
              fetch(`${VENDOR}?${query.toString()}`, { redirect: "manual" }),
            failure
          )
        );
      }
      return { messageId: ids[0] ?? "" };
    },
  };
}

/** One form for each phone, with no id, so a lost request is not retryable. */
export function formPush(): PushProvider {
  const failure: Failure = (message, cause) =>
    new PushError("provider_error", message, { cause });
  return {
    name: "form",
    async send(env, { body: text = "", data, title, to }) {
      if (env.KEY === undefined) {
        throw failure("KEY is not set");
      }
      const tickets: PushTicket[] = [];
      for (const token of to) {
        const body = new URLSearchParams({ ...data, text, title, token });
        await idFrom(
          () => fetch(VENDOR, { body, method: "POST", redirect: "manual" }),
          failure
        );
        tickets.push({ accepted: true, token });
      }
      return tickets;
    },
  };
}
