import { defineConfig } from "vitest/config"
import { fileURLToPath } from "node:url"

export default defineConfig({
  resolve: {
    alias: {
      "@": fileURLToPath(new URL("./src", import.meta.url)),
    },
  },
  test: {
    environment: "node",
    // Same limit as in apps/ui/vitest.config.ts, for the same reason.
    maxWorkers: process.env.CI ? undefined : "50%",
    include: ["src/**/*.test.ts"],
  },
})
