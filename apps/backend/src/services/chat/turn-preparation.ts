import fs from "node:fs/promises"
import path from "node:path"
import {
  designDefaultsSchema,
  type DesignBrief,
  type DesignDefaults,
} from "@betterc0de/schema/design"
import { isRecord } from "@betterc0de/schema/json-read"
import {
  RUNTIME_HOOK_LIMITS,
  runtimeHookRecordSchema,
} from "@betterc0de/schema/runtime-records"
import {
  formatBetterC0deProjectPermissionRulesForPrompt,
  mergePromptSkills,
  mergePromptSubagents,
  projectAgentsToPromptSubagents,
  selectPromptSkillsForProvider,
  type PromptMcp,
  type PromptPermissionRule,
  type PromptSubagent,
  type RuntimePromptSkill,
} from "@betterc0de/schema/prompt-context"
import {
  blockingHookFailureMessage,
  buildHookEnv,
  hookFailureText,
  resolveHookCwd,
  type RuntimeHookPayload,
} from "@betterc0de/schema/runtime-hooks"
import {
  buildSystemInstruction,
  type EnvContext,
} from "@betterc0de/schema/system-instruction"
import type { AppState } from "../../appState"
import { HttpError } from "../../errors"
import { logger } from "../../observability/logger"
import { isCommandApprovalMarkerValid } from "../../security/commandApproval"
import { recordHookRun } from "../desktop-config/hooks"
import {
  promptMcpsFromServers,
  resolveConfiguredMcpServers,
} from "../desktop-config/mcp"
import { desktopConfigStoreFor, runtimeHomeOf } from "../desktop-config/store"
import { resolveAppEffectiveRules } from "../effective-rules"
import type { WorkspaceEffectiveRulesResult } from "@betterc0de/schema"
import { isScratchWorkspacePath } from "../scratchWorkspace"
import { listProjectAgents } from "../workspace/agents"
import { listProjectPermissions } from "../workspace/permissions"
import { listProjectSkills } from "../workspace/resources"

/**
 * A turn's preparation, for every client: the user's "on message send"
 * hooks (for every message, see dispatch.ts), and, for a turn sent with
 * `prepareTurn` (the desktop, the remote web UI and the phone app all send
 * it), the system instruction, built from the user's skills, MCP servers
 * and subagents, the project's own, and the project's rules. The sources
 * are the desktop configuration in the runtime home (`config.runtimeHome`,
 * services/desktop-config), the backend settings and the project folder;
 * the MCP servers are the one list the turn also attaches
 * (`resolveConfiguredMcpServers`). What only the client knows (the chat
 * and focus modes, the design brief, the rule target) comes with the
 * request. `turn-preparation.parity.test.ts` pins the instruction to the
 * one the desktop built itself before it left this to the backend.
 */

type PreparationState = Pick<AppState, "config" | "settings"> &
  // Decides whether a project may add MCP servers; without it none may.
  Partial<Pick<AppState, "agentPermissions">>

/** The parts of a `/chat/send` request that the preparation reads. */
export interface PreparedTurnRequest {
  thread_id: string
  message: string
  model_id: string
  provider_kind: string
  provider_instance_id?: string | null
  project_path?: string | null
  rule_target_path?: string | null
  chat_mode?: string | null
  /** The composer's focus overlay (security, frontend, …). */
  special_mode?: string | null
  permission_level?: string | null
  app_mode?: "agent" | "editor" | "design" | null
  /** The chat's design brief (Canvas mode), from the client. */
  design_context?: DesignBrief | null
}

export interface RuntimeHookEntry {
  id: string
  event: string
  command: string
  enabled: boolean
  /**
   * Whether the stored approval marker matches this exact command
   * (security/commandApproval.ts). Unapproved commands are never run here.
   */
  approved: boolean
}

/** Most entries read from one settings file or folder. */
const MAX_ENTRIES = 256
/** Approval kind of hook commands (apps/shell/hooks-ipc.cjs). */
const HOOK_APPROVAL_KIND = "hook"
/** Largest settings file read (the desktop's MCP store allows 4 MB). */
const MAX_FILE_BYTES = 4 * 1024 * 1024

function isMissing(error: unknown): boolean {
  const code = (error as { code?: unknown } | null)?.code
  return code === "ENOENT" || code === "ENOTDIR"
}

function text(value: unknown): string {
  return typeof value === "string" ? value : ""
}

function strings(value: unknown): string[] {
  return Array.isArray(value)
    ? value.filter((entry): entry is string => typeof entry === "string")
    : []
}

async function readTextFile(file: string): Promise<string | null> {
  try {
    const stat = await fs.stat(file)
    if (!stat.isFile() || stat.size > MAX_FILE_BYTES) return null
    return await fs.readFile(file, "utf8")
  } catch (error) {
    if (isMissing(error)) return null
    throw error
  }
}

/** A settings file's JSON, or `null` when it is missing or not JSON (logged). */
async function readJsonFile(file: string): Promise<unknown> {
  const content = await readTextFile(file)
  if (content === null) return null
  try {
    return JSON.parse(content) as unknown
  } catch (error) {
    logger.warn(
      { file, err: error instanceof Error ? error.message : String(error) },
      "turn preparation: a settings file is not JSON; it is left out"
    )
    return null
  }
}

async function directoryNames(dir: string): Promise<string[]> {
  try {
    const entries = await fs.readdir(dir, { withFileTypes: true })
    return entries
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name)
      .slice(0, MAX_ENTRIES)
  } catch (error) {
    if (isMissing(error)) return []
    throw error
  }
}

const RUNTIME_HOOKS_CACHE_MAX = 16
const runtimeHooksCache = new Map<
  string,
  {
    readonly mtimeMs: number
    readonly size: number
    readonly hooks: RuntimeHookEntry[]
  }
>()
const RUNTIME_DIR_CACHE_TTL_MS = 30_000
const runtimeSkillsCache = new Map<
  string,
  {
    readonly dirMtimeMs: number
    readonly checkedAt: number
    readonly skills: RuntimePromptSkill[]
  }
>()
const runtimeSubagentsCache = new Map<
  string,
  {
    readonly dirMtimeMs: number
    readonly checkedAt: number
    readonly subagents: PromptSubagent[]
  }
>()

async function statMtimeMs(target: string): Promise<number | null> {
  try {
    const stat = await fs.stat(target)
    return stat.mtimeMs
  } catch (error) {
    if (isMissing(error)) return null
    throw error
  }
}

/** The user's skills (`skills/<id>/manifest.json` and `content.md`), enabled ones. */
export async function readRuntimeSkills(
  home: string
): Promise<RuntimePromptSkill[]> {
  const dir = path.join(home, "skills")
  const dirMtimeMs = await statMtimeMs(dir)
  if (dirMtimeMs === null) {
    runtimeSkillsCache.delete(dir)
    return []
  }
  const now = Date.now()
  const cached = runtimeSkillsCache.get(dir)
  if (
    cached &&
    cached.dirMtimeMs === dirMtimeMs &&
    now - cached.checkedAt < RUNTIME_DIR_CACHE_TTL_MS
  ) {
    return cached.skills.map((skill) => ({ ...skill }))
  }
  const names = await directoryNames(dir)
  if (names.length === 0) {
    runtimeSkillsCache.set(dir, { dirMtimeMs, checkedAt: now, skills: [] })
    return []
  }
  const entries = await Promise.all(
    names.map(async (name): Promise<RuntimePromptSkill | null> => {
      const [manifest, content] = await Promise.all([
        readJsonFile(path.join(dir, name, "manifest.json")),
        readTextFile(path.join(dir, name, "content.md")),
      ])
      if (!isRecord(manifest) || manifest.enabled === false) return null
      return {
        name: text(manifest.name),
        content: content ?? "",
        providerKinds: strings(manifest.providerKinds),
        providerInstanceIds: strings(manifest.providerInstanceIds),
        source: text(manifest.source),
        sourcePath: text(manifest.sourcePath),
      }
    })
  )
  const skills = entries.filter(
    (entry): entry is RuntimePromptSkill => entry !== null
  )
  if (runtimeSkillsCache.size >= 16) runtimeSkillsCache.clear()
  runtimeSkillsCache.set(dir, { dirMtimeMs, checkedAt: now, skills })
  return skills.map((skill) => ({ ...skill }))
}

/** The user's subagents (`subagents/<id>/manifest.json` and `prompt.md`), enabled ones. */
export async function readRuntimeSubagents(
  home: string
): Promise<PromptSubagent[]> {
  const dir = path.join(home, "subagents")
  const dirMtimeMs = await statMtimeMs(dir)
  if (dirMtimeMs === null) {
    runtimeSubagentsCache.delete(dir)
    return []
  }
  const now = Date.now()
  const cached = runtimeSubagentsCache.get(dir)
  if (
    cached &&
    cached.dirMtimeMs === dirMtimeMs &&
    now - cached.checkedAt < RUNTIME_DIR_CACHE_TTL_MS
  ) {
    return cached.subagents.map((subagent) => ({ ...subagent }))
  }
  const names = await directoryNames(dir)
  if (names.length === 0) {
    runtimeSubagentsCache.set(dir, {
      dirMtimeMs,
      checkedAt: now,
      subagents: [],
    })
    return []
  }
  const entries = await Promise.all(
    names.map(async (name): Promise<PromptSubagent | null> => {
      const [manifest, prompt] = await Promise.all([
        readJsonFile(path.join(dir, name, "manifest.json")),
        readTextFile(path.join(dir, name, "prompt.md")),
      ])
      if (!isRecord(manifest) || manifest.enabled === false) return null
      return {
        name: text(manifest.name),
        description: text(manifest.description),
        prompt: prompt ?? "",
        source: text(manifest.source),
        sourcePath: text(manifest.sourcePath),
      }
    })
  )
  const subagents = entries.filter(
    (entry): entry is PromptSubagent => entry !== null
  )
  if (runtimeSubagentsCache.size >= 16) runtimeSubagentsCache.clear()
  runtimeSubagentsCache.set(dir, { dirMtimeMs, checkedAt: now, subagents })
  return subagents.map((subagent) => ({ ...subagent }))
}

/**
 * The user's hooks (`hooks.json`); one without an event runs on message send,
 * as on the desktop. Read strictly, like the desktop does: a missing file is
 * "no hooks", but a file that cannot be read, is not JSON, or is not a list
 * of hooks throws. Reporting "no hooks" instead would let a message pass the
 * user's blocking hooks unchecked.
 */
export async function readRuntimeHooks(
  home: string
): Promise<RuntimeHookEntry[]> {
  const file = path.join(home, "hooks.json")
  let content: string
  let statMtime = 0
  let statSize = 0
  try {
    const stat = await fs.stat(file)
    if (!stat.isFile()) throw new Error("hooks.json is not a file")
    if (stat.size > RUNTIME_HOOK_LIMITS.maxFileBytes) {
      throw new Error(
        `hooks.json is larger than ${RUNTIME_HOOK_LIMITS.maxFileBytes} bytes`
      )
    }
    const cached = runtimeHooksCache.get(file)
    if (
      cached &&
      cached.mtimeMs === stat.mtimeMs &&
      cached.size === stat.size
    ) {
      return cached.hooks
    }
    statMtime = stat.mtimeMs
    statSize = stat.size
    content = await fs.readFile(file, "utf8")
  } catch (error) {
    runtimeHooksCache.delete(file)
    if (isMissing(error)) return []
    throw error
  }
  let stored: unknown
  try {
    stored = JSON.parse(content) as unknown
  } catch {
    throw new Error("hooks.json is not valid JSON")
  }
  if (!Array.isArray(stored) || !stored.every(isRecord)) {
    throw new Error("hooks.json is not a list of hooks")
  }
  if (stored.length > RUNTIME_HOOK_LIMITS.maxHooks) {
    throw new Error(
      `hooks.json lists more than ${RUNTIME_HOOK_LIMITS.maxHooks} hooks`
    )
  }
  const parsedHooks = stored.map((entry, index) => {
    // The desktop reads a hook without an event as a message hook and one
    // without `enabled` as switched on; records from older releases have
    // neither. The rest is the shared record (runtime-records.ts).
    const event = text(entry.event) || "on_message_send"
    const record = runtimeHookRecordSchema.safeParse({
      ...entry,
      event,
      enabled: entry.enabled ?? true,
    })
    const command = text(entry.command)
    if (!record.success) {
      // A message hook that does not read as a hook stops every message
      // rather than being skipped. One for another event is never run here.
      if (event === "on_message_send") {
        const issue = record.error.issues[0]
        const where = issue?.path?.length ? ` (${issue.path.join(".")})` : ""
        throw new Error(
          `hooks.json entry ${index + 1} is not a valid hook${where}: ${issue?.message ?? "invalid"}`
        )
      }
      return {
        id: text(entry.id),
        event,
        command,
        enabled: entry.enabled !== false,
        approved: false,
      }
    }
    return {
      id: record.data.id,
      event: record.data.event,
      command: record.data.command,
      enabled: record.data.enabled,
      approved:
        command.trim() !== "" &&
        isCommandApprovalMarkerValid(
          HOOK_APPROVAL_KIND,
          command,
          entry.approval
        ),
    }
  })
  if (runtimeHooksCache.size >= RUNTIME_HOOKS_CACHE_MAX) {
    runtimeHooksCache.clear()
  }
  runtimeHooksCache.set(file, {
    mtimeMs: statMtime,
    size: statSize,
    hooks: parsedHooks,
  })
  return parsedHooks
}

interface PromptContext {
  skills: RuntimePromptSkill[]
  mcps: PromptMcp[]
  subagents: PromptSubagent[]
  permissionRules: PromptPermissionRule[]
}

/**
 * The user's and the project's skills, MCP servers and subagents, merged as
 * the desktop merges them. Like the desktop, a project whose settings do
 * not load contributes nothing, and settings that do not load at all leave
 * the prompt without them; both are logged here.
 */
async function gatherPromptContext(
  state: PreparationState,
  projectPath: string | null
): Promise<PromptContext> {
  const context: PromptContext = {
    skills: [],
    mcps: [],
    subagents: [],
    permissionRules: [],
  }
  const home = runtimeHomeOf(state.config)

  // Run all independent prompt-context I/O in a single concurrent wave instead
  // of three sequential waterfalls (runtime -> MCP -> project). Preserve exact
  // failure-isolation semantics: if desktop skills/subagents fail, return early
  // with empty context just as before.
  const desktopTask = home
    ? Promise.all([readRuntimeSkills(home), readRuntimeSubagents(home)])
        .then(([skills, subagents]) => ({
          ok: true as const,
          skills,
          subagents,
        }))
        .catch((error: unknown) => ({ ok: false as const, error }))
    : Promise.resolve({
        ok: true as const,
        skills: [] as RuntimePromptSkill[],
        subagents: [] as PromptSubagent[],
      })

  const mcpTask = resolveConfiguredMcpServers(state, projectPath ?? "")
    .then((servers) => ({
      ok: true as const,
      mcps: promptMcpsFromServers(servers),
    }))
    .catch((error: unknown) => ({ ok: false as const, error }))

  const projectTask = projectPath
    ? Promise.all([
        listProjectSkills(projectPath),
        listProjectAgents(projectPath),
        listProjectPermissions(projectPath),
      ])
        .then(([projectSkills, projectAgents, permissions]) => ({
          ok: true as const,
          projectSkills,
          projectAgents,
          permissions,
        }))
        .catch((error: unknown) => ({ ok: false as const, error }))
    : null

  const [desktopResult, mcpResult, projectResult] = await Promise.all([
    desktopTask,
    mcpTask,
    projectTask,
  ])

  if (!desktopResult.ok) {
    logger.warn(
      {
        err:
          desktopResult.error instanceof Error
            ? desktopResult.error.message
            : String(desktopResult.error),
      },
      "turn preparation: the desktop's skills and subagents did not load; the turn goes without them"
    )
    return context
  }
  context.skills = desktopResult.skills
  context.subagents = desktopResult.subagents

  if (mcpResult.ok) {
    context.mcps = mcpResult.mcps
  } else {
    logger.warn(
      {
        err:
          mcpResult.error instanceof Error
            ? mcpResult.error.message
            : String(mcpResult.error),
      },
      "turn preparation: the MCP servers did not resolve; the prompt lists none"
    )
  }

  if (!projectResult) return context
  if (!projectResult.ok) {
    logger.warn(
      {
        projectPath,
        err:
          projectResult.error instanceof Error
            ? projectResult.error.message
            : String(projectResult.error),
      },
      "turn preparation: the project's skills and agents did not load; the turn goes without them"
    )
    return context
  }

  context.permissionRules = projectResult.permissions
  context.skills = mergePromptSkills(
    context.skills,
    projectResult.projectSkills.map((skill) => ({
      name: skill.name,
      content: skill.content,
      source: "betterc0de",
      sourcePath: skill.sourcePath,
    }))
  )
  context.subagents = mergePromptSubagents(
    context.subagents,
    projectAgentsToPromptSubagents(projectResult.projectAgents)
  )
  return context
}

/** The operating system as the desktop names it in the prompt. */
function desktopOsName(platform: NodeJS.Platform = process.platform): string {
  if (platform === "win32") return "windows"
  if (platform === "darwin") return "macos"
  return "linux"
}

function envContext(projectPath: string | null): EnvContext {
  return {
    os: desktopOsName(),
    shell: "bash",
    projectPath: projectPath || undefined,
    projectName: projectPath
      ? projectPath.replace(/\\/g, "/").split("/").pop()
      : undefined,
  }
}

/**
 * The user's own rules where the project's rules do not resolve: the
 * backend setting, else the desktop's older `rules.md`, as the desktop read
 * them (apps/ui runtime-config `getCustomRules`).
 */
async function userRuntimeRules(state: PreparationState): Promise<string> {
  const settings = state.settings.get() as unknown as {
    custom_rules?: unknown
  }
  const configured = text(settings.custom_rules)
  if (configured.trim()) return configured
  const home = runtimeHomeOf(state.config)
  if (!home) return configured
  try {
    return (await readTextFile(path.join(home, "rules.md"))) ?? configured
  } catch {
    return configured
  }
}

/** The Canvas mode style and font presets the user keeps (settings `design_defaults`). */
function designDefaults(state: PreparationState): DesignDefaults | null {
  const settings = state.settings.get() as unknown as {
    design_defaults?: unknown
  }
  if (settings.design_defaults === undefined) return null
  const parsed = designDefaultsSchema.safeParse(settings.design_defaults)
  return parsed.success ? parsed.data : null
}

/**
 * Settings → Chat → Visual Replies (`visual_replies`). The settings service
 * parses with the schema, which defaults it to on; only an explicit `true`
 * adds the instruction.
 */
function visualRepliesEnabled(state: PreparationState): boolean {
  const settings = state.settings.get() as unknown as {
    visual_replies?: unknown
  }
  return settings.visual_replies === true
}

/**
 * The system instruction for a prepared turn: the shared builder, the
 * user's and the project's skills, MCP servers and subagents, the project's
 * rules, and the chat's modes and design brief from the request. A chat
 * without a folder runs in its scratch workspace (dispatch.ts) but is told,
 * as the desktop tells it, that no project is open.
 */
export interface PreparedTurnInstructionResult {
  readonly systemInstruction: string
  /**
   * Already-resolved effective rules for `(request.project_path, request.rule_target_path)`,
   * when the turn belongs to a real project (not a scratch workspace) and rule
   * resolution succeeded. Reused by `dispatch.ts` so the exact same rules walk
   * never executes twice on one turn.
   */
  readonly effectiveRulesResolution: WorkspaceEffectiveRulesResult | null
}

/**
 * The system instruction for a prepared turn, alongside the resolved effective
 * rules so the caller does not repeat the filesystem walk a second time.
 */
export async function buildPreparedTurnInstructionWithRules(
  state: PreparationState,
  request: PreparedTurnRequest
): Promise<PreparedTurnInstructionResult> {
  const requestedPath = request.project_path?.trim() || null
  const projectPath =
    requestedPath && isScratchWorkspacePath(state.config.dataDir, requestedPath)
      ? null
      : requestedPath

  // Run prompt-context gathering and effective-rules resolution concurrently.
  const [context, rulesOutcome] = await Promise.all([
    gatherPromptContext(state, projectPath),
    projectPath
      ? resolveAppEffectiveRules(state, {
          workspaceRoot: projectPath,
          targetPath: request.rule_target_path ?? null,
        })
          .then((resolution) => ({ ok: true as const, resolution }))
          .catch((error: unknown) => ({ ok: false as const, error }))
      : Promise.resolve(null),
  ])

  let effectiveRules: string | null = null
  let effectiveRulesLoaded = false
  let effectiveRulesResolution: WorkspaceEffectiveRulesResult | null = null
  if (rulesOutcome) {
    if (rulesOutcome.ok) {
      effectiveRules = rulesOutcome.resolution.content || null
      effectiveRulesLoaded = true
      effectiveRulesResolution = rulesOutcome.resolution
    } else {
      logger.warn(
        {
          projectPath,
          err:
            rulesOutcome.error instanceof Error
              ? rulesOutcome.error.message
              : String(rulesOutcome.error),
        },
        "turn preparation: the project's rules did not resolve"
      )
    }
  }
  const customRules = effectiveRulesLoaded ? "" : await userRuntimeRules(state)
  const projectRules = [
    effectiveRules,
    formatBetterC0deProjectPermissionRulesForPrompt(context.permissionRules),
  ]
    .map((value) => value?.trim())
    .filter((value): value is string => Boolean(value))
    .join("\n\n")

  const systemInstruction = buildSystemInstruction(
    request.chat_mode || "agent",
    request.special_mode ?? null,
    request.permission_level ?? null,
    envContext(projectPath),
    selectPromptSkillsForProvider(context.skills, {
      providerKind: request.provider_kind,
      providerInstanceId: request.provider_instance_id ?? null,
    }),
    context.mcps,
    customRules,
    context.subagents,
    projectRules || null,
    request.app_mode ?? "agent",
    request.design_context ?? null,
    designDefaults(state),
    { visualReplies: visualRepliesEnabled(state) }
  )

  return { systemInstruction, effectiveRulesResolution }
}

export async function buildPreparedTurnInstruction(
  state: PreparationState,
  request: PreparedTurnRequest
): Promise<string> {
  const { systemInstruction } = await buildPreparedTurnInstructionWithRules(
    state,
    request
  )
  return systemInstruction
}

/**
 * Runs the user's enabled "on message send" hooks, in order, before every
 * message from every client (the desktop no longer runs them itself). The
 * first that fails refuses the message (422 `message_hook_failed`). Each
 * run's outcome is recorded in `hooks.json` (`recordHookRun`, through the
 * backend's config store), where Settings → Hooks shows it.
 *
 * Fails closed: an unreadable `hooks.json`, or an enabled hook whose command
 * the user has not approved on the desktop (no valid approval marker),
 * refuses the message instead of skipping the hook. Nothing unapproved is
 * ever run, and a blocking hook is never silently left out.
 */
export async function runMessageSendHooks(
  state: PreparationState & Pick<AppState, "shellSessions">,
  request: PreparedTurnRequest,
  /** Throws to refuse the message once it is known that a hook would run. */
  beforeFirstHook?: () => void
): Promise<void> {
  const home = runtimeHomeOf(state.config)
  if (!home) return
  let stored: RuntimeHookEntry[]
  try {
    stored = await readRuntimeHooks(home)
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error)
    logger.warn({ err: reason }, "turn preparation: hooks.json is unreadable")
    throw new HttpError(
      422,
      `Your hooks (hooks.json) could not be read: ${reason}. Fix or remove the file on the desktop; messages are not sent until it can be read.`,
      "message_hook_failed"
    )
  }
  const hooks = stored.filter(
    (hook) =>
      hook.enabled &&
      hook.event === "on_message_send" &&
      hook.command.trim() !== ""
  )
  if (hooks.length === 0) return
  const unapproved = hooks.find((hook) => !hook.approved)
  if (unapproved) {
    throw new HttpError(
      422,
      `Hook "${unapproved.command}" is not approved on this computer. Open Settings → Hooks in BetterC0de on the desktop and save it again to approve its command.`,
      "message_hook_failed"
    )
  }
  const payload: RuntimeHookPayload = {
    threadId: request.thread_id,
    message: request.message,
    modelId: request.model_id,
    providerKind: request.provider_kind,
    projectPath: request.project_path ?? undefined,
  }
  const store = desktopConfigStoreFor(state.config)
  beforeFirstHook?.()
  for (const hook of hooks) {
    let failure: string | null = null
    let exitCode: number | null = null
    try {
      const result = await state.shellSessions.runCommand({
        command: hook.command,
        cwd: resolveHookCwd(payload),
        env: buildHookEnv("on_message_send", payload),
      })
      exitCode = result.exitCode
      if (!result.success) failure = hookFailureText(result)
    } catch (error) {
      failure = error instanceof Error ? error.message : String(error)
    }
    if (store) {
      recordHookRun(store, hook.id, {
        status: failure === null ? "success" : "error",
        exitCode,
        error: failure,
      })
    }
    if (failure !== null) {
      throw new HttpError(
        422,
        blockingHookFailureMessage(hook.command, failure),
        "message_hook_failed"
      )
    }
  }
}
