import { createHash } from "node:crypto"
import os from "node:os"
import path from "node:path"
import type { ProviderModel } from "../contracts"
import { CliModelSnapshot, cliAccountIdentity } from "../CliModelSnapshot"
import type { AntigravityAcpAdapterOptions } from "./AntigravityAcpAdapter"
import { readCachedAntigravityAuthEmail } from "./AntigravityProviderStatus"

function antigravityConfigDir(options: AntigravityAcpAdapterOptions): string {
  const home = options.modelHomeDir ?? os.homedir()
  return path.join(home, ".gemini", "antigravity-cli")
}

export function antigravityModelAccountIdentity(
  options: AntigravityAcpAdapterOptions
): string | null {
  if (options.modelAccountIdentity !== undefined) {
    return options.modelAccountIdentity
  }
  const email = readCachedAntigravityAuthEmail(options.binaryPath)
  const credential = cliAccountIdentity(
    "antigravity",
    antigravityConfigDir(options),
    email
  )
  if (credential) return credential
  const apiKey =
    options.environment?.find(
      (entry) =>
        entry.name === "GEMINI_API_KEY" || entry.name === "GOOGLE_API_KEY"
    )?.value ??
    process.env.GEMINI_API_KEY ??
    process.env.GOOGLE_API_KEY
  return apiKey?.trim()
    ? createHash("sha256").update(apiKey.trim()).digest("hex")
    : null
}

export function antigravityAccountModels(
  options: AntigravityAcpAdapterOptions
): ReadonlyArray<ProviderModel> {
  const account = antigravityModelAccountIdentity(options)
  if (!account) return []
  const instanceId = options.providerInstanceId ?? "antigravity"
  return (
    new CliModelSnapshot(options.modelCacheDir).read(
      "antigravity",
      instanceId,
      account
    ) ?? []
  )
}

export function saveAntigravityAccountModels(
  options: AntigravityAcpAdapterOptions,
  models: ReadonlyArray<ProviderModel>
): void {
  new CliModelSnapshot(options.modelCacheDir).write(
    "antigravity",
    options.providerInstanceId ?? "antigravity",
    antigravityModelAccountIdentity(options),
    models
  )
}
