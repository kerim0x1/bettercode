import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import {
  resolveAntigravityBinary,
  resolveAntigravityBinaryAsync,
} from "./AntigravityBinaryResolution"

describe("AntigravityBinaryResolution", () => {
  let tempRoot: string
  const originalPath = process.env.PATH
  const originalLocalAppData = process.env.LOCALAPPDATA

  beforeEach(() => {
    tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), "agy-bin-res-"))
    vi.spyOn(os, "homedir").mockReturnValue(tempRoot)
    process.env.PATH = ""
    process.env.LOCALAPPDATA = path.join(tempRoot, "LocalAppData")
  })

  afterEach(() => {
    vi.restoreAllMocks()
    process.env.PATH = originalPath
    if (originalLocalAppData === undefined) delete process.env.LOCALAPPDATA
    else process.env.LOCALAPPDATA = originalLocalAppData
    fs.rmSync(tempRoot, { recursive: true, force: true })
  })

  it("trusts an explicit absolute file path", async () => {
    const customBin = path.join(tempRoot, "custom-agy.exe")
    fs.writeFileSync(customBin, "bin")

    expect(resolveAntigravityBinary(customBin)).toEqual({
      binaryPath: path.resolve(customBin),
      source: "config",
    })
    expect(await resolveAntigravityBinaryAsync(customBin)).toEqual({
      binaryPath: path.resolve(customBin),
      source: "config",
    })
  })

  it("returns null for a missing explicit path", async () => {
    const missing = path.join(tempRoot, "does-not-exist", "agy")
    expect(resolveAntigravityBinary(missing)).toBeNull()
    expect(await resolveAntigravityBinaryAsync(missing)).toBeNull()
  })

  it("finds agy in the canonical installer directory before PATH", async () => {
    const homeDir =
      process.platform === "win32"
        ? path.join(process.env.LOCALAPPDATA!, "agy", "bin")
        : path.join(tempRoot, ".local", "bin")
    const binaryName = process.platform === "win32" ? "agy.exe" : "agy"
    fs.mkdirSync(homeDir, { recursive: true })
    const homeBin = path.join(homeDir, binaryName)
    fs.writeFileSync(homeBin, "home-bin")

    const pathDir = path.join(tempRoot, "other-path")
    fs.mkdirSync(pathDir, { recursive: true })
    fs.writeFileSync(path.join(pathDir, binaryName), "path-bin")
    process.env.PATH = pathDir

    expect(resolveAntigravityBinary()).toEqual({
      binaryPath: path.resolve(homeBin),
      source: "antigravity-home",
    })
    expect(await resolveAntigravityBinaryAsync()).toEqual({
      binaryPath: path.resolve(homeBin),
      source: "antigravity-home",
    })
  })

  it("falls back to PATH when not present in canonical install directories", async () => {
    const pathDir = path.join(tempRoot, "bin-on-path")
    const binaryName = process.platform === "win32" ? "agy.exe" : "agy"
    fs.mkdirSync(pathDir, { recursive: true })
    const pathBin = path.join(pathDir, binaryName)
    fs.writeFileSync(pathBin, "path-bin")
    process.env.PATH = pathDir

    expect(resolveAntigravityBinary("agy")).toEqual({
      binaryPath: path.resolve(pathBin),
      source: "path",
    })
    expect(await resolveAntigravityBinaryAsync("agy")).toEqual({
      binaryPath: path.resolve(pathBin),
      source: "path",
    })
  })
})
