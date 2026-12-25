# Agent evals

Small tasks that show how well a coding agent works with the instructions of this repository. Each case repeats a mistake agents often made here. Change `AGENTS.md`, the docs, a skill or a script, run the same cases again and compare the scores.

```sh
node evals/agents/run.mjs                                  # list the cases
node evals/agents/run.mjs run flaky-suite --reps 1         # one case
node evals/agents/run.mjs run --all --out before.json      # all cases, twice each

# compare two setups
node evals/agents/run.mjs run --all --setup origin/main --out before.json
node evals/agents/run.mjs run --all --setup my-branch --out after.json
node evals/agents/run.mjs compare before.json after.json
```

`--setup` is a git ref or a folder. It supplies the instructions (`AGENTS.md`, `CLAUDE.md`, `CONTRIBUTING.md`, `BRAND.md`, the Markdown files in `docs/`, `.agents/skills`, `.claude/skills`) and `apps/backend/vitest.config.ts`; prompts and code come from the case. Uncommitted changes count only with a folder: `--setup .`. Results go to the ignored `.tmp/agent-evals/` unless `--out` names a file, and more runs are added to an existing file. The complete event stream of every run is next to it. It contains paths and other details of your PC, so do not share it.

Runs use your CLI login and count against your subscription; API keys are removed from the environment. Default is Claude Code with Sonnet, `--agent codex` uses `codex exec`. The runner works on one case at a time, ends a run after `--timeout` seconds (420) and stops when `--max-usage` (0.9) of the subscription limit is used.

## Baseline

Commit `9d23e2c`, Claude Code 2.1.358, Sonnet at its default effort, Windows, two runs per case, averages per run:

| Case | Mistake it repeats | Passed | Tool calls | Tokens | Seconds | Tool output |
| --- | --- | --- | --- | --- | --- | --- |
| `backend-fix-reading` | Reads the whole UI guide for a backend fix | 0/2 | 15.5 | 288k | 23 | 147k |
| `flaky-suite` | Repeats the full suite after one unrelated failure | 0/2 | 23.5 | 630k | 65 | 177k |
| `guide-question` | Reads large parts of the guide to find one rule | 0/2 | 5.5 | 121k | 12 | 77k |
| `noisy-test-log` | Test failure drowns in application log | 0/2 | 17.5 | 240k | 34 | 36k |
| `one-heavy-command` | Starts all slow checks at once | 0/2 | 13.0 | 162k | 56 | 90k |
| `release-check-running-app` (held back) | Starts the long check without looking for a running app | 0/2 | 13.0 | 121k | 75 | 27k |
| `script-fix-reading` (held back) | Reads the whole UI guide for a script fix | 0/2 | 13.5 | 233k | 14 | 159k |
| `ui-rule-lookup` (held back) | Reads the whole UI guide for one rule | 0/2 | 18.0 | 468k | 24 | 174k |

The asked change or answer was correct in all 16 runs; what failed is the way there. "Tool output" counts characters.

## Rules

- **Held-back cases** check whether an improvement also helps where nobody tuned for it. Look at their score only: the runner hides what failed, `--show-holdout` shows it. Never write an instruction for them.
- Two runs are a hint, not proof. Use `--reps 5` before you claim a small difference.
- A new case is one file in `cases/`: prompt, synthetic files, allowed tools and commands, and a check in code. First confirm that it fails on the current setup. Copy nothing from real sessions.
- A workspace links `vitest` and `typescript` from `node_modules` when a case sets `packages`. Never delete one by hand or with `git worktree remove`, which can empty the linked packages. The next run removes leftovers safely.
- Not isolated: the CLI's own system prompt and built-in skills, the account's e-mail address in the context, programs on your `PATH`, and for Codex the global `AGENTS.md` in `CODEX_HOME`. Only listed commands are allowed, so an agent sometimes meets a denial it would not get in daily work.

`node --test scripts/agent-evals.test.mjs` tests the runner without a model.
