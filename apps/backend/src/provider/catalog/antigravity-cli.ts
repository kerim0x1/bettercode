import type { ProviderDefinition } from "./types"

/**
 * Google Antigravity CLI — Google's local `agy` binary. Uses the user's
 * existing CLI login (`agy login`, Google Account / Gemini Enterprise / ADC)
 * or a GEMINI_API_KEY env fallback. BetterC0de drives it over the native Agent
 * Client Protocol (`agy acp`); credentials stay with the CLI and OS keyring.
 *
 * Backend runtime adapter:
 * `apps/backend/src/provider/runtime/antigravity/AntigravityAcpAdapter.ts`
 * (a profile over the shared `runtime/acp/AcpAdapterBase.ts`).
 */
export const antigravityCli: ProviderDefinition = {
  id: "antigravity",
  name: "Antigravity",
  description:
    "Google's local `agy` binary — uses your Antigravity CLI login (Google Account, Gemini Enterprise, or GEMINI_API_KEY).",
  defaultModels: [],
  enabledByDefault: true,
  docsUrl: "https://antigravity.google/docs/cli/reference",
  authMethods: [
    {
      type: "cli",
      label: "Antigravity CLI",
      command: "agy",
      versionArgs: ["--version"],
      installHint:
        process.platform === "win32"
          ? "irm https://antigravity.google/cli/install.ps1 | iex"
          : "curl -fsSL https://antigravity.google/cli/install.sh | bash",
      loginCommand: "agy login",
    },
  ],
}
