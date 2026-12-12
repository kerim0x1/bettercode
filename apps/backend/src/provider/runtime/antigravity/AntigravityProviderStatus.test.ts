import { describe, expect, it } from "vitest"
import {
  parseAntigravityLoginStatus,
  parseAntigravityVersion,
} from "./AntigravityProviderStatus"

describe("AntigravityProviderStatus parsing", () => {
  it("extracts semver version from `agy --version` output", () => {
    expect(
      parseAntigravityVersion({ stdout: "1.5.28\n", stderr: "", code: 0 })
    ).toBe("1.5.28")
    expect(
      parseAntigravityVersion({
        stdout: "agy version 1.6.0-beta.2",
        stderr: "",
        code: 0,
      })
    ).toBe("1.6.0-beta.2")
    expect(
      parseAntigravityVersion({ stdout: "1.5.28", stderr: "err", code: 1 })
    ).toBeNull()
  })

  it("parses signed-in Google OAuth output from `agy login --status`", () => {
    expect(
      parseAntigravityLoginStatus({
        stdout: "Signed in as dev@example.com (Google OAuth).\n",
        stderr: "",
        code: 0,
      })
    ).toEqual({
      configured: true,
      status: "ready",
      auth: {
        status: "authenticated",
        type: "oauth",
        label: "Google OAuth",
        email: "dev@example.com",
      },
    })
  })

  it("marks exit code 1 without env API key as unauthenticated", () => {
    const parsed = parseAntigravityLoginStatus({
      stdout: "Not signed in.\n",
      stderr: "",
      code: 1,
    })
    expect(parsed.configured).toBe(false)
    expect(parsed.status).toBe("error")
    expect(parsed.auth.status).toBe("unauthenticated")
    expect(parsed.message).toContain("agy login")
  })

  it("accepts GEMINI_API_KEY fallback when CLI OAuth is not signed in", () => {
    expect(
      parseAntigravityLoginStatus(
        { stdout: "Not signed in.", stderr: "", code: 1 },
        { GEMINI_API_KEY: "test-key" }
      )
    ).toEqual({
      configured: true,
      status: "ready",
      auth: {
        status: "authenticated",
        type: "api-key",
        label: "GEMINI_API_KEY",
      },
    })
  })

  it("reports timeouts as transient errors with unknown auth", () => {
    const parsed = parseAntigravityLoginStatus({
      stdout: "",
      stderr: "Command timed out after 6000ms.",
      code: -1,
    })
    expect(parsed.configured).toBe(false)
    expect(parsed.status).toBe("error")
    expect(parsed.auth.status).toBe("unknown")
  })
})
