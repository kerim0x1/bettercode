import { describe, expect, it } from "vitest"
import { parseCliArgs, stringifyCliArgs } from "./cli-parse"

describe("stringifyCliArgs", () => {
  it.each([
    ["JSON with a space", ["--config", '{"a": 1}']],
    ["an empty argument", ["-e", "", "--last"]],
    ["an argument that is itself quoted", ['"quoted"', "'single'"]],
    ["a path with spaces", ["--root", "C:\\Program Files\\Tool\\"]],
    ["an apostrophe next to a space", ["it's here"]],
  ])("writes %s so that it reads back unchanged", (_name, args) => {
    expect(parseCliArgs(stringifyCliArgs(args))).toEqual(args)
  })

  it("leaves arguments that need no quotes as they are", () => {
    expect(stringifyCliArgs(["-y", '{"a":1}', "--name=it's"])).toBe(
      `-y {"a":1} --name=it's`
    )
    expect(stringifyCliArgs(undefined)).toBe("")
  })
})
