import { defineConfig } from "vitest/config"

// For `npx vitest run <path>` in the repository root. The npm scripts and CI
// name each app's own config.
export default defineConfig({
  test: { projects: ["apps/ui", "apps/backend", "apps/mobile"] },
})
