/**
 * Up to two initials for an avatar, falling back to `?` for an unnameable account.
 *
 * Runs of whitespace collapse, so a padded or double-spaced name gives the same answer as
 * a clean one. A name with no word characters at all (better-auth allows an empty `name`)
 * gives `?` rather than an empty circle.
 *
 * A phone number in international form gives its last two digits. A phone sign-up has the
 * number as its name until the person types one, and every such name starts with `+`.
 */
// Graphemes, not UTF-16 code units: `"🦊"[0]` is half a surrogate pair and renders as
// "�", and an accent typed as a combining mark is a second code unit of one letter.
const GRAPHEMES = new Intl.Segmenter(undefined, { granularity: "grapheme" });

function graphemes(text: string): string[] {
  return Array.from(GRAPHEMES.segment(text), (part) => part.segment);
}

const PHONE_NAME = /^\+\d{7,15}$/;
const PHONE_SEPARATORS = /[\s().-]/g;

export function initialsOf(name: string): string {
  const compact = name.replaceAll(PHONE_SEPARATORS, "");
  if (PHONE_NAME.test(compact)) {
    return compact.slice(-2);
  }
  const initials = graphemes(
    name
      .trim()
      .split(/\s+/)
      .map((part) => graphemes(part)[0] ?? "")
      .join("")
      // Uppercase BEFORE slicing. `toUpperCase` can expand one character into two —
      // "ß" becomes "SS" — so slicing first would return three characters and break the
      // two-initial contract the avatar circle is sized for.
      .toUpperCase()
  )
    .slice(0, 2)
    .join("");

  return initials || "?";
}
