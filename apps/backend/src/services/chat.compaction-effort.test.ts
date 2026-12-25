import { expect, it } from "vitest"
import { settingsSchema } from "@betterc0de/schema"
import { resolveThreadContextCompactionModelSelection } from "./chat"

it.each([
  ["claude-opus-4-7", "xhigh"],
  ["claude-opus-4-5", "max"],
])("keeps the chosen extra-high effort where %s has it", (model, effort) => {
  const settings = settingsSchema.parse({
    providers: { claude: { enabled: true } },
  })

  expect(
    resolveThreadContextCompactionModelSelection(settings, {
      instanceId: "claude",
      model,
      options: [{ id: "effort", value: "xhigh" }],
    })
  ).toEqual({
    instanceId: "claude",
    model,
    options: [{ id: "effort", value: effort }],
  })
})
