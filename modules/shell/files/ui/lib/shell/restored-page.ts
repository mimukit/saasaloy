// It is a .ts file with no imports so the tool repo can unit-test it under `node --test`
// with a plain EventTarget and no DOM.

/**
 * Runs `listener` each time the browser restores the page from its back-forward cache.
 * That restore fires `pageshow` with `persisted` set and no focus event, so a query that
 * refetches on focus would keep its stale data. Returns the function that stops listening.
 */
export function onRestoredPage(
  listener: () => void,
  target: EventTarget = window
): () => void {
  const onPageShow = (event: Event) => {
    if ("persisted" in event && event.persisted === true) {
      listener();
    }
  };
  target.addEventListener("pageshow", onPageShow);
  return () => {
    target.removeEventListener("pageshow", onPageShow);
  };
}
