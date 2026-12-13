/** Per-window opt-in. Never stored in preferences or enabled in packaged builds. */
export const affectUI =
  import.meta.env.DEV &&
  typeof window !== "undefined" &&
  (new URLSearchParams(window.location.search).get("ui") ??
    import.meta.env.MODE) === "affect"
