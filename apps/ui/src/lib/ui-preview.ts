import { hasElectronApi } from "@/services/ipc-facade"

// The normal desktop and paired browser share one design. Only the Vite
// development server can opt into the isolated sample workspace.
const params =
  typeof window !== "undefined"
    ? new URLSearchParams(window.location.search)
    : null
export const affectUI =
  !!params &&
  (import.meta.env.MODE !== "test" || params.get("ui") === "affect") &&
  !(import.meta.env.DEV && params.get("ui") === "classic")
export const demoAvailable =
  import.meta.env.DEV &&
  affectUI &&
  params?.get("demo") === "on" &&
  !hasElectronApi() &&
  window.__BETTERC0DE__?.mode !== "remote_http"
