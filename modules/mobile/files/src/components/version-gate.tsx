import * as Application from "expo-application";
import { useEffect, useState } from "react";
import type { ReactNode } from "react";
import { UpdateRequired } from "@mobile/components/update-required";
import { fetchMinBuild } from "@mobile/lib/api";
import { gateState, parseBuildNumber } from "@mobile/lib/version-gate";
import type { GateState } from "@mobile/lib/version-gate";

/**
 * Renders the app, and swaps it for the "update required" screen when the api reports a
 * minimum build above this one. It asks once per launch and never blocks the first
 * screen on the answer.
 */
export function VersionGate({ children }: { children: ReactNode }) {
  const [state, setState] = useState<GateState>("supported");

  useEffect(() => {
    let active = true;
    void fetchMinBuild().then((minBuild) => {
      if (active) {
        setState(
          gateState(parseBuildNumber(Application.nativeBuildVersion), minBuild)
        );
      }
    });
    return () => {
      active = false;
    };
  }, []);

  return state === "update-required" ? <UpdateRequired /> : children;
}
