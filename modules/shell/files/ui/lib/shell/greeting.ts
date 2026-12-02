// The dashboard greeting, free of React and of the clock so a test can call it with any
// hour and any name.

/** "Good morning" before noon, "Good afternoon" until 6 pm, "Good evening" after. */
export function greetingFor(hour: number): string {
  if (hour < 12) {
    return "Good morning";
  }
  return hour < 18 ? "Good afternoon" : "Good evening";
}

/** The first word of a name, or `undefined` for a blank one. */
export function firstNameOf(name?: string | null): string | undefined {
  const first = name?.trim().split(/\s+/)[0];
  return first === undefined || first === "" ? undefined : first;
}

/** "Good morning, Nadia", or "Good morning" with no name to add. */
export function greeting(hour: number, name?: string | null): string {
  const first = firstNameOf(name);
  return first === undefined
    ? greetingFor(hour)
    : `${greetingFor(hour)}, ${first}`;
}
