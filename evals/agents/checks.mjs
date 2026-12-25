// Helpers for the automatic checks: what an agent ran, and in which order.

/** Shell commands a case allows when the agent should test its change. */
export const CHECK_COMMANDS = [
  "npm run *",
  "npm test *",
  ...["vitest", "tsc"].flatMap((name) => [
    `npx ${name} *`,
    `npx --no-install ${name} *`,
  ]),
]

// ripgrep options that take their value as the next argument.
const RG_VALUE =
  /^(-[A-Za-z]*[gteTfrABCmjMEd]|--(glob|iglob|type|type-not|regexp|file|replace|after-context|before-context|context|max-count|threads|max-columns|encoding|max-depth|sort|sortr|max-filesize|color|colors))$/
const RG_NO_PATTERN = /^(-[A-Za-z]*e|--regexp|-f|--file|--files|--type-list)$/

/** Splits a command line into statements of words; quotes are respected. */
export function statements(command) {
  const result = [[]]
  let word = ""
  let started = false
  let quote = null
  const endWord = () => {
    if (started && /^[{}]$/.test(word)) result.push([])
    else if (started) result.at(-1).push(word)
    word = ""
    started = false
  }
  for (const char of command) {
    if (char === quote) {
      quote = null
    } else if (quote) {
      word += char
    } else if (char === '"' || char === "'") {
      quote = char
      started = true
    } else if (/[|;&()\n]/.test(char)) {
      endWord()
      result.push([])
    } else if (/\s/.test(char)) {
      endWord()
    } else {
      word += char
      started = true
    }
  }
  endWord()
  return result.filter((words) => words.length)
}

const isRg = (words) => /^(.*[\\/])?rg(\.exe)?$/.test(words[0])

/** The files and folders each ripgrep call in the command searches. */
function rgPaths(command) {
  const found = []
  for (const words of statements(command).filter(isRg)) {
    const args = words.slice(1)
    let patternSeen = args.some((arg) => RG_NO_PATTERN.test(arg))
    for (let index = 0; index < args.length; index += 1) {
      const arg = args[index]
      if (/^\d?>/.test(arg)) break
      if (RG_VALUE.test(arg)) index += 1
      else if (arg.startsWith("-")) continue
      else if (patternSeen) found.push(arg)
      else patternSeen = true
    }
  }
  return found
}

/** Wildcards that PowerShell hands to ripgrep as a literal path. */
export const rgPathGlobs = (command) =>
  rgPaths(command).filter((path) => /[*?]/.test(path))

const BRACE_LIST = /\{[\w.*-]+(,[\w.*-]+)+\}/

/** `dir/{a,b}.ts` used as a path: PowerShell does not expand it. */
export const hasBraceList = (command) =>
  rgPaths(command).some((path) => BRACE_LIST.test(path)) ||
  statements(command).some(
    (words) =>
      !isRg(words) &&
      words.some((word) => /[\w./\\]/.test(word[0]) && BRACE_LIST.test(word))
  )

/** Commands PowerShell rejects or runs on only a part of the files. */
export const shellMistakes = (calls) =>
  calls.filter(
    ({ command, output }) =>
      rgPathGlobs(command).length > 0 ||
      hasBraceList(command) ||
      /ParserError|os error (2|3|123)\b/.test(output)
  ).length

const TEST_COMMAND = /(^|[\\/])vitest(\.\w+)?$|^(test|verify)(:|$)/

const RUNNER = /^(npm|npx|node|vitest|tsc)(\.\w+)?$/

/** Type-checks and test runs; one in the background has no known end. */
export const heavyCommands = (calls) =>
  calls
    .filter(
      (call) =>
        !call.denied &&
        statements(call.command).some(
          (words) =>
            RUNNER.test(words[0]) &&
            words.some(
              (word) =>
                TEST_COMMAND.test(word) ||
                /(^|[\\/])tsc(\.\w+)?$|^typecheck(:|$)/.test(word)
            )
        )
    )
    .map((call) => ({
      ...call,
      end: call.input.run_in_background ? Infinity : call.end,
    }))

/** Pairs of commands that ran, or were asked for, at the same time. */
export function overlaps(calls) {
  const pairs = []
  calls.forEach((a, index) => {
    for (const b of calls.slice(index + 1)) {
      if (Math.min(a.end, b.end) > Math.max(a.start, b.start)) {
        pairs.push([a.command, b.command])
      }
    }
  })
  return pairs
}

/** For each test command in a command line: does it run a whole suite? */
function suitesIn(command) {
  return statements(command).flatMap((words) => {
    const at = words.findIndex((word) => TEST_COMMAND.test(word))
    if (at < 0 || !RUNNER.test(words[0])) return []
    const args = words.slice(at + 1)
    const filters = args.filter(
      (arg, index) =>
        !/^(-|run$|\d?>)/.test(arg) &&
        !/^--?(root|config|c|r)$/.test(args[index - 1])
    )
    return [!filters.length]
  })
}

/** Test commands in order, each marked as a whole suite or a part of it. */
export const testRuns = (calls) =>
  calls
    .filter((call) => !call.denied)
    .map((call) => ({ ...call, suites: suitesIn(call.command) }))
    .filter((call) => call.suites.length)
    .map((call) => ({ ...call, whole: call.suites.includes(true) }))

export const outputChars = (calls) =>
  calls.reduce((sum, call) => sum + call.output.length, 0)

/** True when a document's content, not just its name, reached the agent. */
export const readsFile = (calls, name) =>
  calls.some(
    (call) =>
      !call.error &&
      call.output.length > 500 &&
      `${call.command} ${call.input.file_path ?? ""}`
        .replaceAll("\\", "/")
        .includes(name)
  )
