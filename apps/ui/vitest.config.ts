import path from "path"
import { defineConfig } from "vitest/config"

export default defineConfig({
  test: {
    // `.tsx` is included so components can be rendered in tests. This needs no
    // jsdom and no testing-library: `renderToStaticMarkup` produces HTML in
    // plain node, which is enough to assert on the things that actually
    // regressed here — theme classes, aria attributes, and whether a piece of
    // information is visible at all rather than hover-only.
    include: ["src/**/*.test.{ts,tsx}"],
    environment: "node",
    // The default is one worker less than the machine has threads. On 8 cores
    // with 16 threads, 8 workers finish as fast as 15, need less memory and
    // leave room for another run. VITEST_MAX_WORKERS overrides this. CI has
    // the machine to itself and keeps the default.
    maxWorkers: process.env.CI ? undefined : "50%",
    // A test that takes 0.3 s alone has hit the default of 5 s on a machine at
    // full load. A real hang still fails, only later.
    testTimeout: 15_000,
    hookTimeout: 15_000,
    globals: true,
    // Opt-in: `npm run test:coverage` (needs @vitest/coverage-v8). No
    // thresholds yet; the report establishes the baseline to ratchet from.
    coverage: {
      provider: "v8",
      reporter: ["text-summary", "html", "lcov"],
      reportsDirectory: "coverage",
      include: ["src/**/*.{ts,tsx}"],
      exclude: ["src/**/*.test.{ts,tsx}", "src/**/*.d.ts", "src/test-utils/**"],
    },
  },
  resolve: {
    alias: [
      // `@betterc0de/schema` resolves through npm workspaces — no explicit
      // alias needed. `@/*` stays for renderer-internal imports.
      { find: "@", replacement: path.resolve(__dirname, "./src") },
      // Vitest resolves packages with the `development` condition, and for that
      // one the icon package loads about 5,100 files, about 2 s in every test
      // file that reaches it. This is the one-file build that `vite build` uses.
      {
        find: /^@hugeicons\/core-free-icons$/,
        replacement: "@hugeicons/core-free-icons/dist/esm/index.min",
      },
      // monaco-editor names only a `module` entry, which Vitest does not read:
      // `vitest related` and `--changed` load every file and stop there.
      {
        find: /^monaco-editor$/,
        replacement: "monaco-editor/esm/vs/editor/editor.main.js",
      },
    ],
  },
})
