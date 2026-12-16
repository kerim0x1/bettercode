import assert from "node:assert/strict"
import { createRequire } from "node:module"
import { test } from "node:test"

const require = createRequire(import.meta.url)
const {
  ORCHESTRATOR_PROMPT_MAX_TASKS,
  parseOrchestrationPrompt: parse,
} = require("@betterc0de/schema")

test("direct requests use only the explicit count and leave the provider open", () => {
  for (const [prompt, count] of [
    ["spawn mal 20 agents", 20],
    ["Starte bitte 4 Sub-Agents und prüfe das Projekt.", 4],
    ["Bitte spawne mir mal 3 Subagenten für den Review.", 3],
    ["Kannst du bitte 20 Agenten spawnen?", 20],
    ["Könntest du mir bitte mal 3 Agenten starten und die Tests prüfen?", 3],
    ["  Please launch 2 sub agents to review 5 files.  ", 2],
    ["SPAWN 1 AGENT!", 1],
    ["spawn 512 agents", 512],
  ]) {
    assert.deepEqual(parse(prompt), { groups: [{ count }] }, prompt)
  }
  assert.equal(ORCHESTRATOR_PROMPT_MAX_TASKS, 64)
})

test("only an explicit spawn verb can request a single provider without an agent noun", () => {
  assert.deepEqual(parse("spawn 5 Gemini"), {
    groups: [{ count: 5, provider: "antigravity" }],
  })
  assert.deepEqual(parse("Spawne bitte 2 Claude Sonnet 5.5"), {
    groups: [{ count: 2, provider: "claude", model: "Claude Sonnet 5.5" }],
  })
  assert.equal(parse("use 5 Claude"), null)
  assert.equal(parse("Starte 4 Gemini"), null)
})

test("one agent noun can qualify a list of independently counted providers", () => {
  const groups = [
    { count: 30, provider: "codex" },
    { count: 5, provider: "claude" },
    { count: 5, provider: "antigravity" },
    { count: 2, provider: "grok_cli" },
  ]
  assert.deepEqual(
    parse("Spawn 30 ChatGPT, 5 Claude, 5 Gemini und 2 Grok Agenten"),
    { groups }
  )
  assert.deepEqual(
    parse(
      "Start 30 Codex agents, 5 Claude Code, 5 Antigravity, and 2 Grok CLI"
    ),
    { groups }
  )
})

test("a verified total is not an extra group and model versions are not counts", () => {
  const groups = [
    { count: 30, provider: "codex", model: "GPT-6.1 Sol" },
    { count: 5, provider: "claude", model: "Claude Sonnet 5.5" },
    { count: 5, provider: "antigravity", model: "Gemini 4" },
    { count: 2, provider: "grok_cli" },
  ]
  const list = "30 GPT-6.1 Sol, 5 Claude Sonnet 5.5, 5 Gemini 4, 2 Grok"
  assert.deepEqual(parse(`spawn 42 agents: ${list}`), { groups })
  assert.deepEqual(parse(`spawn 42 agents, ${list}`), { groups })
  assert.deepEqual(parse(`spawn 42 agents; ${list}`), { groups })
  assert.deepEqual(parse(`Starte 42 Agenten, davon ${list}`), { groups })
  assert.deepEqual(parse(`spawn ${list}`), { groups })
  assert.equal(parse(`spawn 41 agents: ${list}`), null)
  assert.equal(parse(`spawn 43 agents: ${list}`), null)
})

test("a provider after the noun can name a model without selecting a default", () => {
  assert.deepEqual(parse("spawn 5 agents with Claude"), {
    groups: [{ count: 5, provider: "claude" }],
  })
  assert.deepEqual(parse("spawn 3 agents: 2 with Claude and 1 with Grok"), {
    groups: [
      { count: 2, provider: "claude" },
      { count: 1, provider: "grok_cli" },
    ],
  })
  assert.deepEqual(
    parse("Starte 2 Agenten mit Gemini 4 Neon und 3 Grok 4.7 Fast-Agenten"),
    {
      groups: [
        { count: 2, provider: "antigravity", model: "Gemini 4 Neon" },
        { count: 3, provider: "grok_cli", model: "Grok 4.7 Fast" },
      ],
    }
  )
  assert.deepEqual(parse("spawn 3 agents using gpt-6.1-sol to check 4 tests"), {
    groups: [{ count: 3, provider: "codex", model: "gpt-6.1-sol" }],
  })
})

test("reordered Gemini names keep the version separate from the worker count", () => {
  const neon = { count: 5, provider: "antigravity", model: "Gemini 4 Neon" }
  for (const prompt of [
    "spawn mal 5 neon 4 gemini sub agents",
    "Starte 5 Gemini Neon 4 Subagenten",
    "spawn 5 agents with NEON-GEMINI-4",
    "Kannst du bitte 5 Neon 4 Gemini Agenten spawnen?",
  ])
    assert.deepEqual(parse(prompt), { groups: [neon] }, prompt)
  assert.deepEqual(
    parse("spawn 6 agents: 5 Neon 4 Gemini und 1 Claude auf Extra High"),
    {
      groups: [neon, { count: 1, provider: "claude" }],
      effort: "Extra High",
    }
  )
  assert.deepEqual(parse("spawn 2 Gemini Flash 3.5 agents"), {
    groups: [{ count: 2, provider: "antigravity", model: "Gemini 3.5 Flash" }],
  })
})

test("a requested effort belongs to the whole turn", () => {
  assert.deepEqual(
    parse("Spawn mal bitte 5 Gemini 4 Neon Agents und Extra High."),
    {
      groups: [{ count: 5, provider: "antigravity", model: "Gemini 4 Neon" }],
      effort: "Extra High",
    }
  )
  assert.deepEqual(parse("spawn 20 agents with xhigh to review the code"), {
    groups: [{ count: 20 }],
    effort: "xhigh",
  })
})

test("mentions, examples, conditions and negations do not request agents", () => {
  for (const prompt of [
    "How do I spawn 20 agents?",
    "What if I spawn 20 agents?",
    "Kannst du 20 Agenten spawnen?",
    "Kannst du bitte 20 Agenten beschreiben?",
    "Kannst du bitte 20 Agenten spawnen, falls die Tests scheitern?",
    "Implement support for spawn 20 agents",
    "Wenn ich schreibe: spawn mal 20 agents, soll das funktionieren.",
    "Do not spawn 20 agents",
    "Bitte starte keine 20 Agenten",
    "Starte 20 Agenten bitte nicht.",
    "Spawn 20 agents, but only if needed.",
    "Spawn 20 agents if the tests fail.",
    "Spawn 20 agents is an example command.",
    "spawn 20 agents?",
    "Spawn 20 agents. Is this a valid command?",
    "Review this example.\nSpawn 20 agents",
    "„Starte 20 Agenten“",
    "> spawn 20 agents",
    "`spawn 20 agents`",
    "```text\nspawn 20 agents\n```",
    "spawn(20, agents)",
  ])
    assert.equal(parse(prompt), null, prompt)
})

test("ambiguous counts or unknown providers invalidate the entire request", () => {
  for (const prompt of [
    "spawn agents",
    "spawn up to 20 agents",
    "spawn 0 agents",
    "spawn -2 agents",
    "spawn 2.5 agents",
    "spawn 2 or 3 agents",
    "spawn 3 agents, not 4",
    "spawn 3 agents with Claude or Grok",
    "spawn 3 agents with Claude and Grok",
    "spawn 3 agents with Claude and Other",
    "spawn 3 agents with UnknownModel",
    "spawn 3 agents with GPT-6.1 Mystery",
    "spawn 5 Mystery 4 Gemini sub agents",
    "spawn 5 Neon 4 Claude sub agents",
    "spawn 5 Neon 4 Gemini sub agents bitte nicht",
    "spawn 5 Neon 4 Gemini sub agents oder Codex",
    "spawn 5 Neon 4 Gemini sub agents, falls nötig",
    "spawn 3 UnknownModel agents",
    "spawn 2 Claude agents, 0 Gemini",
    "spawn 2 Claude agents, -1 Gemini",
    "spawn 2 Claude agents and 1 Unsupported",
    "spawn 3 agents: 2 Claude, 1 Unsupported",
    "spawn 5 agents, 2 Claude, 4 Gemini",
    "spawn GPT-6.1 Sol agents",
    "spawn 3 ChatGPT prompts",
  ])
    assert.equal(parse(prompt), null, prompt)
})
