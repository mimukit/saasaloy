import type {
  PushEnv,
  PushProvider,
  PushTicket,
  ResolvedPushMessage,
} from "../provider";

// The local provider: it writes each push to the Worker's log and sends nothing. No
// account and no network. Set `PUSH_PROVIDER=console` to select it.
//
// Never select it in production: the title and body go to the log whole.
//
// The factory is `consolePush`, so the generated import cannot shadow the global `console`.

export function consolePush(): PushProvider {
  return {
    name: "console",

    send(_env: PushEnv, message: ResolvedPushMessage): Promise<PushTicket[]> {
      const lines = [
        "───── push (console provider) ─────",
        `id:      ${message.id}`,
        `devices: ${message.to.map(masked).join(", ")}`,
        `ttl:     ${message.ttlSeconds}s`,
        `data:    ${JSON.stringify(message.data)}`,
        "",
        message.title,
        ...(message.body ? [message.body] : []),
        "───────────────────────────────────",
      ];
      console.log(lines.join("\n"));

      // No receipt id: there is nothing to ask about later.
      return Promise.resolve(
        message.to.map((token) => ({ accepted: true, token }))
      );
    },
  };
}

/** A real token can reach this provider, and whoever holds one can push to that phone. */
function masked(token: string): string {
  return `…${token.slice(-6)}`;
}
