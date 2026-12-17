import { useEffect, useId, useState } from "react";
import type { SubmitEvent } from "react";
import { REGEXP_ONLY_DIGITS } from "input-otp";

import { AuthAlert, AuthCard } from "@repo/ui/blocks/auth/auth-card";
import { Button } from "@repo/ui/components/shell/button";
import {
  Field,
  FieldDescription,
  FieldLabel,
} from "@repo/ui/components/shell/field";
// oxlint-disable-next-line no-restricted-imports -- InputOTP is the base code field, and the shell set has no twin of it
import {
  InputOTP,
  InputOTPGroup,
  InputOTPSlot,
} from "@repo/ui/components/input-otp";

// The code step of a phone sign-up and of a reset. `auth-phone` ships it into `@repo/ui`
// when `shell` is installed. The card holds the code field and the resend countdown, a
// clock being local state a block may keep. It checks only the length: the app checks the
// code in `onSubmit` and returns a message when the code is wrong.
//
// One box per digit over the base `input-otp` primitive. The boxes are drawn; the field
// itself is one hidden numeric input with `autocomplete="one-time-code"`, so the phone
// keyboard fills it from the SMS and a pasted code with spaces or dashes keeps its digits.

export function CodeInputCard({
  sentTo,
  length,
  resendSeconds,
  onSubmit,
  onResend,
  onBack,
  title = "Enter the code",
  submitLabel = "Continue",
}: {
  /** Where the code went, as the screen shows it, such as `+1 202 555 0150`. */
  sentTo: string;
  /** Digits in the code. The `auth-phone` config section's `codeLength`. */
  length: number;
  /** The wait before "Send a new code", in seconds. The section's `resendSeconds`. */
  resendSeconds: number;
  /** Called with the code. Resolve to a message to show it, or to `undefined`. */
  onSubmit: (code: string) => Promise<string | undefined>;
  /**
   * Send a new code. Resolve to `undefined` when it went: the clock restarts and a line
   * says so. Resolve to a message when it did not go, or to `null` when nothing was sent
   * and there is nothing to say, such as while another request runs. In both the clock
   * stays at 0.
   */
  onResend: () => Promise<string | null | undefined>;
  /** Back to the number step. */
  onBack: () => void;
  title?: string;
  submitLabel?: string;
}) {
  const [code, setCode] = useState("");
  const [pending, setPending] = useState(false);
  const [resending, setResending] = useState(false);
  // The message for the last code checked or the last resend. An edit hides it.
  const [answer, setAnswer] = useState<string | null>(null);
  const [incomplete, setIncomplete] = useState(false);
  // True after a resend that went, until the next check or resend.
  const [resent, setResent] = useState(false);
  const [remaining, setRemaining] = useState(resendSeconds);
  const fieldId = useId();

  // One tick a second until the clock reaches 0. The effect re-arms on each tick, so it
  // holds no stale `remaining`. At 0 no timer is set, and clearing an unset one is a no-op.
  useEffect(() => {
    const timer =
      remaining > 0
        ? window.setTimeout(() => {
            setRemaining((previous) => previous - 1);
          }, 1000)
        : undefined;
    return () => {
      window.clearTimeout(timer);
    };
  }, [remaining]);

  const message = incomplete ? `Enter all ${String(length)} digits.` : answer;

  async function check(value: string) {
    setPending(true);
    let result: string | undefined;
    try {
      result = await onSubmit(value);
    } catch (error) {
      setPending(false);
      throw error;
    }
    setPending(false);
    setAnswer(result === undefined || result === "" ? null : result);
  }

  function handleSubmit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending || resending) {
      return;
    }
    if (code.length < length) {
      setIncomplete(true);
      return;
    }
    setIncomplete(false);
    setAnswer(null);
    setResent(false);
    void check(code);
  }

  async function resend() {
    setResending(true);
    setAnswer(null);
    setIncomplete(false);
    setResent(false);
    let result: string | null | undefined;
    try {
      result = await onResend();
    } catch (error) {
      setResending(false);
      throw error;
    }
    setResending(false);
    if (result === undefined || result === "") {
      setCode("");
      setRemaining(resendSeconds);
      setResent(true);
    } else if (result !== null) {
      setAnswer(result);
    }
  }

  return (
    <AuthCard
      title={title}
      description={`We sent a ${String(length)}-digit code by SMS to ${sentTo}.`}
    >
      <form
        noValidate
        onSubmit={handleSubmit}
        className="mt-6 flex flex-col gap-4"
      >
        <Field>
          <FieldLabel htmlFor={fieldId}>Code</FieldLabel>
          <InputOTP
            id={fieldId}
            name="code"
            maxLength={length}
            inputMode="numeric"
            autoComplete="one-time-code"
            pattern={REGEXP_ONLY_DIGITS}
            pasteTransformer={(pasted) => pasted.replaceAll(/\D/g, "")}
            autoFocus
            value={code}
            aria-invalid={message === null ? undefined : true}
            onChange={(value) => {
              setCode(value);
              setIncomplete(false);
              setAnswer(null);
            }}
          >
            <InputOTPGroup>
              {Array.from({ length }, (_, index) => (
                <InputOTPSlot
                  key={index}
                  index={index}
                  aria-invalid={message === null ? undefined : true}
                  className="size-11 font-mono text-lg tabular-nums"
                />
              ))}
            </InputOTPGroup>
          </InputOTP>
          <FieldDescription aria-live="polite">
            {remaining > 0 ? (
              `You can ask for a new code in ${String(remaining)} s.`
            ) : (
              <button
                type="button"
                onClick={() => {
                  void resend();
                }}
                disabled={resending}
                className="text-foreground focus-visible:ring-ring rounded-sm font-medium underline underline-offset-4 outline-none hover:no-underline focus-visible:ring-2 disabled:opacity-64"
              >
                {resending ? "Sending a new code" : "Send a new code"}
              </button>
            )}
          </FieldDescription>
        </Field>
        {resent && message === null ? (
          <p role="status" className="text-muted-foreground text-sm">
            We sent a new code to {sentTo}.
          </p>
        ) : null}
        <AuthAlert error={message} />
        <Button type="submit" size="lg" loading={pending} className="mt-1">
          {submitLabel}
        </Button>
        <Button
          type="button"
          variant="ghost"
          onClick={onBack}
          disabled={pending}
        >
          Change number
        </Button>
      </form>
    </AuthCard>
  );
}
