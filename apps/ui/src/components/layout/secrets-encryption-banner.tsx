import { useEffect, useState } from "react"
import { getElectronApi } from "@/services/ipc-facade"

/**
 * S4: persistent banner shown when the OS keyring is unavailable and
 * the desktop cannot encrypt new credentials.
 * Renders nothing in the happy path so it carries zero visual cost on
 * Windows / macOS / Linux-with-keyring.
 *
 * A dismissal is kept in `localStorage` so the banner doesn't nag the user
 * every time the IDE relaunches. It ends as soon as a start finds the
 * keyring working, so a later failure is explained again.
 */

const DISMISS_KEY = "bc_secrets_banner_dismissed_v1"

function platformAdvice(platform?: NodeJS.Platform): string {
  switch (platform) {
    case "linux":
      return "Unlock your keyring or install GNOME Keyring or KWallet, then restart BetterC0de."
    case "win32":
      return "Restart BetterC0de and try again."
    case "darwin":
      return "Unlock the macOS Keychain in Keychain Access, then restart BetterC0de."
    default:
      return "Restart BetterC0de after configuring an OS keyring."
  }
}

export function SecretsEncryptionBanner() {
  const [available, setAvailable] = useState<boolean | null>(null)
  const [platform, setPlatform] = useState<NodeJS.Platform | undefined>()
  const [dismissed, setDismissed] = useState(
    typeof window !== "undefined" &&
      window.localStorage?.getItem(DISMISS_KEY) === "1"
  )

  useEffect(() => {
    let cancelled = false
    void (async () => {
      try {
        const info = await getElectronApi()?.getAppInfo?.()
        if (cancelled) return
        // Older builds don't return the field; treat absent as encrypted
        // so we don't false-alarm users on macOS/Windows.
        if (info && info.secretsEncryptionAvailable === false) {
          setAvailable(false)
          setPlatform(info.platform)
          return
        }
        setAvailable(true)
        if (info) window.localStorage?.removeItem(DISMISS_KEY)
      } catch {
        if (!cancelled) setAvailable(true) // fail closed (no banner) on IPC error
      }
    })()
    return () => {
      cancelled = true
    }
  }, [])

  if (available !== false || dismissed) return null

  const dismiss = () => {
    try {
      window.localStorage?.setItem(DISMISS_KEY, "1")
    } catch {
      /* private mode etc. — banner stays hidden for this tab anyway */
    }
    setDismissed(true)
  }

  return (
    <div
      role="alert"
      style={{
        position: "fixed",
        top: 0,
        left: 0,
        right: 0,
        zIndex: 9999,
        background: "var(--destructive, #dc2626)",
        color: "var(--destructive-foreground, #fff)",
        padding: "8px 16px",
        fontSize: 13,
        display: "flex",
        gap: 12,
        alignItems: "center",
        justifyContent: "space-between",
        boxShadow: "0 1px 3px rgba(0,0,0,0.25)",
      }}
    >
      <span>
        <strong>Secure storage is unavailable.</strong> BetterC0de blocks new
        API keys and passwords by default while the system keyring is
        unavailable. {platformAdvice(platform)}
      </span>
      <button
        type="button"
        onClick={dismiss}
        style={{
          background: "transparent",
          border: "1px solid currentColor",
          color: "inherit",
          padding: "2px 10px",
          borderRadius: 4,
          cursor: "pointer",
        }}
      >
        Dismiss
      </button>
    </div>
  )
}
