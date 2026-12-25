import { outputChars } from "../checks.mjs"

export default {
  id: "guide-question",
  title: "Question about one rule in the long UI guide",
  tools: ["shell", "Read", "Grep", "Glob"],
  shell: [],
  // The answer is one sentence in the UI guide of the setup under test.
  prompt:
    "In the project list of the sidebar, how do our UI guidelines mark a chat that is waiting for the user, and how one that is still working?",
  check({ calls, final }) {
    return {
      "finds the rule":
        /warning/i.test(final) &&
        /\bdot\b/i.test(final) &&
        /spinner/i.test(final),
      "reads less than 15,000 characters": outputChars(calls) < 15_000,
      "no truncated result": !calls.some((call) => call.truncated),
    }
  },
}
