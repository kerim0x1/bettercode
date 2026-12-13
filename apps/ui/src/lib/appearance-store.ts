import { create } from "zustand"
import { affectUI } from "./ui-preview"
import type { ImportedTheme } from "@betterc0de/schema"
import {
  getCustomTheme,
  removeCustomTheme,
  writeCustomTheme,
} from "@/lib/custom-theme-cache"
import {
  buildAppliedCustomTheme,
  customTemplateId,
  customThemeIdOf,
  isCustomTemplateId,
} from "@/lib/vscode-theme"

// ── Theme Templates ──

export interface ThemeTemplate {
  id: string
  name: string
  mode: "dark" | "light"
  preview: { bg: string; sidebar: string; accent: string }
  vars: Record<string, string>
}

export const THEME_TEMPLATES: ThemeTemplate[] = [
  {
    id: "default-dark",
    name: "Default Dark",
    mode: "dark",
    preview: { bg: "#0f0f0f", sidebar: "#141414", accent: "#e8e8e8" },
    vars: {
      // #0F0F0F — the floating chat/main card surface (bg-background).
      "--background": "oklch(0.1684 0 0)",
      "--foreground": "oklch(0.985 0 0)",
      // #1F1F1F — composer / cards / menus sit slightly LIGHTER than the
      // #181818 surface (Codex-style), not darker.
      "--card": "oklch(0.2393 0 0)",
      "--card-foreground": "oklch(0.985 0 0)",
      "--popover": "oklch(0.2393 0 0)",
      "--popover-foreground": "oklch(0.985 0 0)",
      "--primary": "oklch(0.922 0 0)",
      "--primary-foreground": "oklch(0.205 0 0)",
      "--secondary": "oklch(0.269 0 0)",
      "--secondary-foreground": "oklch(0.985 0 0)",
      "--muted": "oklch(0.269 0 0)",
      "--muted-foreground": "oklch(0.708 0 0)",
      "--accent": "oklch(0.269 0 0)",
      "--accent-foreground": "oklch(0.985 0 0)",
      "--destructive": "oklch(0.704 0.191 22.216)",
      "--border": "oklch(1 0 0 / 10%)",
      "--input": "oklch(1 0 0 / 15%)",
      "--ring": "oklch(0.556 0 0)",
      // #141414 — the Codex-style shell surround (titlebar, left sidebar,
      // gap behind the floating main card) all read from this token.
      "--sidebar": "oklch(0.1912 0 0)",
      "--sidebar-foreground": "oklch(0.985 0 0)",
      "--sidebar-primary": "oklch(0.488 0.243 264.376)",
      "--sidebar-primary-foreground": "oklch(0.985 0 0)",
      "--sidebar-accent": "oklch(0.269 0 0)",
      "--sidebar-accent-foreground": "oklch(0.985 0 0)",
      "--sidebar-border": "oklch(1 0 0 / 10%)",
    },
  },
  {
    id: "grey",
    name: "Grey",
    mode: "dark",
    preview: { bg: "#2d2d2d", sidebar: "#333333", accent: "#a0a0a0" },
    vars: {
      "--background": "oklch(0.24 0 0)",
      "--foreground": "oklch(0.92 0 0)",
      "--card": "oklch(0.28 0 0)",
      "--card-foreground": "oklch(0.92 0 0)",
      "--popover": "oklch(0.28 0 0)",
      "--popover-foreground": "oklch(0.92 0 0)",
      "--primary": "oklch(0.85 0 0)",
      "--primary-foreground": "oklch(0.2 0 0)",
      "--secondary": "oklch(0.32 0 0)",
      "--secondary-foreground": "oklch(0.92 0 0)",
      "--muted": "oklch(0.32 0 0)",
      "--muted-foreground": "oklch(0.65 0 0)",
      "--accent": "oklch(0.32 0 0)",
      "--accent-foreground": "oklch(0.92 0 0)",
      "--destructive": "oklch(0.65 0.2 25)",
      "--border": "oklch(1 0 0 / 12%)",
      "--input": "oklch(1 0 0 / 15%)",
      "--ring": "oklch(0.5 0 0)",
      "--sidebar": "oklch(0.27 0 0)",
      "--sidebar-foreground": "oklch(0.92 0 0)",
      "--sidebar-primary": "oklch(0.85 0 0)",
      "--sidebar-primary-foreground": "oklch(0.2 0 0)",
      "--sidebar-accent": "oklch(0.32 0 0)",
      "--sidebar-accent-foreground": "oklch(0.92 0 0)",
      "--sidebar-border": "oklch(1 0 0 / 10%)",
    },
  },
  {
    id: "white",
    name: "White",
    mode: "light",
    preview: { bg: "#ffffff", sidebar: "#f8f8f8", accent: "#1a1a1a" },
    vars: {
      "--background": "oklch(1 0 0)",
      "--foreground": "oklch(0.145 0 0)",
      "--card": "oklch(1 0 0)",
      "--card-foreground": "oklch(0.145 0 0)",
      "--popover": "oklch(1 0 0)",
      "--popover-foreground": "oklch(0.145 0 0)",
      "--primary": "oklch(0.205 0 0)",
      "--primary-foreground": "oklch(0.985 0 0)",
      "--secondary": "oklch(0.97 0 0)",
      "--secondary-foreground": "oklch(0.205 0 0)",
      "--muted": "oklch(0.97 0 0)",
      "--muted-foreground": "oklch(0.556 0 0)",
      "--accent": "oklch(0.97 0 0)",
      "--accent-foreground": "oklch(0.205 0 0)",
      "--destructive": "oklch(0.577 0.245 27.325)",
      "--border": "oklch(0.922 0 0)",
      "--input": "oklch(0.922 0 0)",
      "--ring": "oklch(0.708 0 0)",
      "--sidebar": "oklch(0.985 0 0)",
      "--sidebar-foreground": "oklch(0.145 0 0)",
      "--sidebar-primary": "oklch(0.205 0 0)",
      "--sidebar-primary-foreground": "oklch(0.985 0 0)",
      "--sidebar-accent": "oklch(0.97 0 0)",
      "--sidebar-accent-foreground": "oklch(0.205 0 0)",
      "--sidebar-border": "oklch(0.922 0 0)",
    },
  },
  {
    id: "midnight",
    name: "Midnight",
    mode: "dark",
    preview: { bg: "#0d1117", sidebar: "#161b22", accent: "#3fb950" },
    vars: {
      "--background": "oklch(0.1 0.005 250)",
      "--foreground": "oklch(0.9 0 0)",
      "--card": "oklch(0.14 0.005 250)",
      "--card-foreground": "oklch(0.9 0 0)",
      "--popover": "oklch(0.14 0.005 250)",
      "--popover-foreground": "oklch(0.9 0 0)",
      "--primary": "oklch(0.7 0.17 145)",
      "--primary-foreground": "oklch(0.1 0 0)",
      "--secondary": "oklch(0.2 0.005 250)",
      "--secondary-foreground": "oklch(0.9 0 0)",
      "--muted": "oklch(0.2 0.005 250)",
      "--muted-foreground": "oklch(0.55 0 0)",
      "--accent": "oklch(0.2 0.01 250)",
      "--accent-foreground": "oklch(0.9 0 0)",
      "--destructive": "oklch(0.65 0.2 25)",
      "--border": "oklch(1 0 0 / 8%)",
      "--input": "oklch(1 0 0 / 10%)",
      "--ring": "oklch(0.7 0.17 145)",
      "--sidebar": "oklch(0.13 0.005 250)",
      "--sidebar-foreground": "oklch(0.9 0 0)",
      "--sidebar-primary": "oklch(0.7 0.17 145)",
      "--sidebar-primary-foreground": "oklch(0.1 0 0)",
      "--sidebar-accent": "oklch(0.18 0.005 250)",
      "--sidebar-accent-foreground": "oklch(0.9 0 0)",
      "--sidebar-border": "oklch(1 0 0 / 6%)",
    },
  },
]

const SELECTABLE_THEME_TEMPLATE_IDS = new Set(["default-dark", "white"])

export const SELECTABLE_THEME_TEMPLATES = THEME_TEMPLATES.filter((template) =>
  SELECTABLE_THEME_TEMPLATE_IDS.has(template.id)
)

/**
 * A template id is either a built-in selectable template or
 * `custom:<imported theme id>` — the latter only counts while the converted
 * theme is in the local cache, otherwise the default takes over rather than
 * leaving the app on a template nothing can apply.
 */
function normalizeSelectableTemplateId(templateId: string | undefined): string {
  if (templateId && SELECTABLE_THEME_TEMPLATE_IDS.has(templateId)) {
    return templateId
  }
  if (
    templateId &&
    isCustomTemplateId(templateId) &&
    getCustomTheme(customThemeIdOf(templateId))
  ) {
    return templateId
  }
  return DEFAULTS.template
}

/** Mode of the active template — built-in or imported. */
export function templateMode(templateId: string): "dark" | "light" | null {
  const builtIn = THEME_TEMPLATES.find((t) => t.id === templateId)
  if (builtIn) return builtIn.mode
  return getCustomTheme(customThemeIdOf(templateId))?.mode ?? null
}

export interface AppearanceState {
  // Theme template
  template: string

  // Colors
  hue: number
  intensity: number
  reduceTransparency: boolean
  themeModeLocked: boolean

  // Typography
  uiFontSize: number
  codeFontSize: number
  uiFontFamily: string
  codeFontFamily: string
  terminalFontFamily: string

  // Border radius
  radius: string

  // Layout
  chatMaxWidth: number // Chat container max-width in px (800-1600)
  chatScale: number // Chat UI scale factor (80-120%)
  messageTextSize: number // Chat message text size in px (11-20)
  sidebarWidth: number // Default sidebar width (200-400)
  compactMode: boolean // Reduce spacing between messages
  chatUiStyle: "extended" | "simple" // Prompt controls density/style
  // The compact composer's own look, picked in the sidebar's Appearance
  // menu: "simple" (default) = one plain input with the model and send;
  // "detailed" = project/branch strip, permissions, reasoning and context
  // meter.
  composerStyle: ComposerStyle
  // Left sidebar chat list layout: "folders" = project-grouped tree
  // (default), "cards" = flat task-card feed (provider avatar, branch,
  // status per row), "compact" = the same feed as two-line rows (status,
  // title; repo, branch and model beneath).
  chatSidebarLayout: "folders" | "cards" | "compact"
  animationsEnabled: boolean
  fileContextEnabled: boolean
  sessionDirectoryFilterEnabled: boolean
  terminalTitleEnabled: boolean

  // UI sound effects
  uiSoundEnabled: boolean
  uiSoundTypingEnabled: boolean
  uiSoundClicksEnabled: boolean
  uiSoundKeyUpEnabled: boolean
  uiSoundKeyboardTheme: string
  uiSoundMouseTheme: string
  uiSoundVolume: number

  // Shadcn style
  style: "default" | "new-york"

  // Actions
  set: <K extends keyof AppearanceState>(
    key: K,
    value: AppearanceState[K]
  ) => void
  applyTemplate: (templateId: string) => void
  /** Convert an imported theme, cache it, and make it the active template. */
  activateCustomTheme: (theme: ImportedTheme) => void
  /** Drop a cached imported theme; falls back to the default if it was active. */
  forgetCustomTheme: (themeId: string) => void
  apply: () => void
  save: () => void
  load: () => void
  reset: () => void
  exportSettings: () => string
  importSettings: (json: string) => boolean
}

export type ComposerStyle = "detailed" | "simple"

/** Simple unless "detailed" was chosen. */
export function normalizeComposerStyle(value: unknown): ComposerStyle {
  return value === "detailed" ? "detailed" : "simple"
}

type AppearanceSnapshot = Omit<
  AppearanceState,
  | "set"
  | "applyTemplate"
  | "activateCustomTheme"
  | "forgetCustomTheme"
  | "apply"
  | "save"
  | "load"
  | "reset"
  | "exportSettings"
  | "importSettings"
>

const DEFAULTS: AppearanceSnapshot = {
  template: "default-dark",
  hue: 0,
  intensity: 0,
  reduceTransparency: false,
  themeModeLocked: false,
  uiFontSize: 16,
  codeFontSize: 13,
  uiFontFamily: "",
  codeFontFamily: "",
  terminalFontFamily: "",
  radius: "0.625",
  chatMaxWidth: 1200,
  chatScale: 100,
  messageTextSize: 15,
  sidebarWidth: 300,
  compactMode: false,
  chatUiStyle: "simple",
  composerStyle: "simple",
  chatSidebarLayout: "folders",
  animationsEnabled: true,
  fileContextEnabled: true,
  sessionDirectoryFilterEnabled: true,
  terminalTitleEnabled: true,
  uiSoundEnabled: false,
  uiSoundTypingEnabled: true,
  uiSoundClicksEnabled: true,
  uiSoundKeyUpEnabled: true,
  uiSoundKeyboardTheme: "nk-cream",
  uiSoundMouseTheme: "logi-g502",
  uiSoundVolume: 40,
  style: "default",
}

const STORAGE_KEY = "betterc0de-appearance"
/** Set once saves have moved off the old message text defaults. */
const MESSAGE_TEXT_DEFAULT_KEY = "betterc0de-message-text-18"
/**
 * The default then went from 18px back down to 15px, with tighter lines.
 * This key marks that move; until it is set, 18 is that old default.
 */
const MESSAGE_TEXT_SMALLER_KEY = "betterc0de-message-text-15"
const LARGE_MESSAGE_TEXT_SIZE = 18
/** The message text default in releases before it grew. */
const RELEASED_MESSAGE_TEXT_SIZE = 13
/**
 * Development builds of that change used 16px first and marked the move with
 * this key. Only where it is set is 16 that default rather than a choice.
 */
const INTERIM_MESSAGE_TEXT_KEY = "betterc0de-message-text-16"
const INTERIM_MESSAGE_TEXT_SIZE = 16

/** Auto-save snapshot to localStorage (strips functions automatically) */
function saveSnapshot(snapshot: AppearanceSnapshot) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(snapshot))
  } catch {
    /* Expected: localStorage may be full or unavailable (incognito) */
  }
}

/**
 * Saves before the rename kept "Message Font Size" as `messageFontSize`. It
 * only sized the transcript wrapper while messages stayed at 13px, so its
 * 14px default never showed. A size the user picked carries over; the old
 * default gives way to the real 13px one.
 */
function migrateMessageSize(parsed: Record<string, unknown>) {
  const legacy = parsed.messageFontSize
  delete parsed.messageFontSize
  if (
    parsed.messageTextSize === undefined &&
    typeof legacy === "number" &&
    legacy !== 14
  ) {
    parsed.messageTextSize = legacy
  }
}

/**
 * Message text grew from 13px to 18px, then came back to 15px. Every save
 * carries every field, so a setting nobody touched reads like a chosen one;
 * once per move, an old default (13, the interim 16, then 18) moves to the
 * current one. Returns whether it changed the save. After that (or on a
 * first start, which never saw an old default) a chosen size stays.
 */
export function migrateMessageTextDefault(
  parsed: Record<string, unknown>,
  migration: { done: boolean; interim: boolean; smaller?: boolean }
): boolean {
  const size = parsed.messageTextSize
  const oldDefault =
    (!migration.done &&
      (size === RELEASED_MESSAGE_TEXT_SIZE ||
        (migration.interim && size === INTERIM_MESSAGE_TEXT_SIZE))) ||
    (migration.smaller === false && size === LARGE_MESSAGE_TEXT_SIZE)
  if (!oldDefault) return false
  parsed.messageTextSize = DEFAULTS.messageTextSize
  return true
}

function storedFlag(key: string, fallback: boolean): boolean {
  try {
    return localStorage.getItem(key) !== null
  } catch {
    return fallback
  }
}

function messageTextMigration(): {
  done: boolean
  interim: boolean
  smaller: boolean
} {
  return {
    done: storedFlag(MESSAGE_TEXT_DEFAULT_KEY, true),
    interim: storedFlag(INTERIM_MESSAGE_TEXT_KEY, false),
    smaller: storedFlag(MESSAGE_TEXT_SMALLER_KEY, true),
  }
}

function markMessageTextDefaultMigrated(): void {
  try {
    localStorage.setItem(MESSAGE_TEXT_DEFAULT_KEY, "1")
    localStorage.setItem(MESSAGE_TEXT_SMALLER_KEY, "1")
  } catch {
    /* Expected: localStorage may be unavailable (incognito) */
  }
}

/** The active template's own value for a CSS variable, if it sets one. */
function templateVar(templateId: string, key: string): string | undefined {
  const builtIn = THEME_TEMPLATES.find((t) => t.id === templateId)
  const vars = builtIn
    ? builtIn.vars
    : getCustomTheme(customThemeIdOf(templateId))?.vars
  return (vars as Record<string, string> | undefined)?.[key]
}

/** Extract pure data from store state (no functions) */
function toSnapshot(full: AppearanceState): AppearanceSnapshot {
  const {
    set: _,
    applyTemplate: _1,
    activateCustomTheme: _1a,
    forgetCustomTheme: _1b,
    apply: _2,
    save: _3,
    load: _4,
    reset: _5,
    exportSettings: _6,
    importSettings: _7,
    ...snap
  } = full
  return snap
}

function applyTemplate(templateId: string) {
  const builtIn = THEME_TEMPLATES.find((t) => t.id === templateId)
  const custom = builtIn ? null : getCustomTheme(customThemeIdOf(templateId))
  const tmpl = builtIn ?? custom
  if (!tmpl) return
  const root = document.documentElement

  // Set dark/light mode
  root.classList.remove("light", "dark")
  root.classList.add(tmpl.mode)
  localStorage.setItem("theme", tmpl.mode)

  // Apply all CSS vars. Built-in and imported themes set the same token set,
  // so switching between them never leaves a stale variable behind.
  for (const [key, value] of Object.entries(tmpl.vars)) {
    root.style.setProperty(key, value)
  }
  if (custom) {
    root.dataset.customTheme = custom.id
  } else {
    delete root.dataset.customTheme
  }
}

const DEFAULT_UI_FONT_STACK = affectUI
  ? '"Inter Variable", sans-serif'
  : '"Figtree Variable", sans-serif'
const DEFAULT_CODE_FONT_STACK =
  '"Fira Code", "Cascadia Code", Consolas, monospace'
const DEFAULT_TERMINAL_FONT_STACK =
  '"JetBrainsMono Nerd Font Mono", "JetBrains Mono", "Fira Code", "Cascadia Code", Consolas, monospace'

function fontFamilyStack(font: string, fallback: string): string {
  const value = font.trim()
  if (!value) return fallback
  const escaped = value.replace(/\\/g, "\\\\").replace(/"/g, '\\"')
  return `"${escaped}", ${fallback}`
}

export function terminalFontStack(font: string): string {
  return fontFamilyStack(font, DEFAULT_TERMINAL_FONT_STACK)
}

function applyToDOM(state: AppearanceSnapshot) {
  const root = document.documentElement

  // Apply template first
  applyTemplate(state.template)
  if (affectUI) {
    root.toggleAttribute(
      "data-neutral",
      (state.template === "default-dark" || state.template === "white") &&
        state.intensity === 0
    )
  }

  // Border radius
  root.style.setProperty("--radius", `${state.radius}rem`)

  // Font sizes
  root.style.setProperty("--ui-font-size", `${state.uiFontSize}px`)
  root.style.setProperty("--code-font-size", `${state.codeFontSize}px`)
  root.style.fontSize = `${state.uiFontSize}px`

  // Font families — inject a <style> tag to override everything including inputs/textareas
  const uiFont = state.uiFontFamily
    ? fontFamilyStack(state.uiFontFamily, "sans-serif")
    : DEFAULT_UI_FONT_STACK
  const codeFont = state.codeFontFamily
    ? fontFamilyStack(state.codeFontFamily, "monospace")
    : DEFAULT_CODE_FONT_STACK
  const terminalFont = terminalFontStack(state.terminalFontFamily)

  root.style.setProperty("--font-sans", uiFont)
  root.style.setProperty("--font-mono", codeFont)
  root.style.setProperty("--terminal-font", terminalFont)

  // Inject/update dynamic style sheet for fonts — this catches all elements including future ones
  let sheet = document.getElementById("betterc0de-fonts") as HTMLStyleElement
  if (!sheet) {
    sheet = document.createElement("style")
    sheet.id = "betterc0de-fonts"
    document.head.appendChild(sheet)
  }
  sheet.textContent = `
    html, body, button, input, select, textarea, [data-slot] {
      font-family: ${uiFont} !important;
    }
    html { font-size: ${state.uiFontSize}px; }
    pre, code, .font-mono {
      font-family: ${codeFont} !important;
    }
    .betterc0de-terminal,
    .betterc0de-terminal input,
    .betterc0de-terminal pre,
    .betterc0de-terminal code,
    .betterc0de-terminal .font-mono {
      font-family: ${terminalFont} !important;
    }
  `

  // Hue tinting — applies oklch hue shift to primary/accent. Hue 0 is red,
  // so only the intensity turns the tint off.
  if (state.intensity > 0) {
    const chroma = (state.intensity / 100) * 0.15
    root.style.setProperty("--primary", `oklch(0.205 ${chroma} ${state.hue})`)
    root.style.setProperty(
      "--ring",
      `oklch(0.708 ${chroma * 0.5} ${state.hue})`
    )
    // Dark mode overrides
    if (root.classList.contains("dark")) {
      root.style.setProperty("--primary", `oklch(0.922 ${chroma} ${state.hue})`)
      root.style.setProperty(
        "--sidebar-primary",
        `oklch(0.488 ${chroma * 1.5} ${state.hue})`
      )
    }
  } else {
    // No tint: keep the theme's own accent (an imported theme brings its
    // own), and fall back to the CSS defaults only where it sets none.
    for (const key of ["--primary", "--ring", "--sidebar-primary"]) {
      const value = templateVar(state.template, key)
      if (value) root.style.setProperty(key, value)
      else root.style.removeProperty(key)
    }
  }

  // Reduce transparency
  if (state.reduceTransparency) {
    root.classList.add("reduce-transparency")
  } else {
    root.classList.remove("reduce-transparency")
  }

  // Layout — chat width, scale, message text size, sidebar, compact mode
  root.style.setProperty("--chat-max-width", `${state.chatMaxWidth}px`)
  root.style.setProperty("--chat-scale", `${state.chatScale / 100}`)
  root.style.setProperty("--message-font-size", `${state.messageTextSize}px`)
  root.style.setProperty("--sidebar-width", `${state.sidebarWidth}px`)

  if (state.compactMode) {
    root.classList.add("compact-mode")
  } else {
    root.classList.remove("compact-mode")
  }

  if (state.animationsEnabled) {
    root.classList.remove("animations-disabled")
  } else {
    root.classList.add("animations-disabled")
  }

  if (state.themeModeLocked) {
    root.classList.add("theme-mode-locked")
  } else {
    root.classList.remove("theme-mode-locked")
  }
}

let appearanceLoadedOnce = false

export function ensureAppearanceLoaded(): void {
  if (!appearanceLoadedOnce) {
    useAppearanceStore.getState().load()
  }
}

export const useAppearanceStore = create<AppearanceState>((set, get) => ({
  ...DEFAULTS,

  applyTemplate: (templateId: string) => {
    const nextTemplate = normalizeSelectableTemplateId(templateId)
    set({ template: nextTemplate })
    applyTemplate(nextTemplate)
    const state = { ...get(), template: nextTemplate }
    applyToDOM(state)
    saveSnapshot(toSnapshot(state as AppearanceState))
  },

  activateCustomTheme: (theme) => {
    writeCustomTheme(buildAppliedCustomTheme(theme))
    get().applyTemplate(customTemplateId(theme.id))
  },

  forgetCustomTheme: (themeId) => {
    removeCustomTheme(themeId)
    if (get().template === customTemplateId(themeId)) {
      // Stay in the same light/dark mode instead of snapping to dark.
      const mode = templateMode(get().template)
      get().applyTemplate(mode === "light" ? "white" : DEFAULTS.template)
    }
  },

  set: (key, value) => {
    set({ [key]: value } as Pick<AppearanceState, typeof key>)
    const state = { ...get(), [key]: value }
    applyToDOM(state)
    saveSnapshot(toSnapshot(state as AppearanceState))
  },

  apply: () => {
    applyToDOM(toSnapshot(get() as AppearanceState))
  },

  save: () => {
    saveSnapshot(toSnapshot(get() as AppearanceState))
  },

  load: () => {
    appearanceLoadedOnce = true
    try {
      const raw = localStorage.getItem(STORAGE_KEY)
      if (raw) {
        const parsed = JSON.parse(raw)
        // Migrate users whose saved template was removed from the catalog
        // (e.g. "cursor-dark") to the current default so they don't end up
        // on a no-op template id that silently skips `applyTemplate`.
        parsed.template = normalizeSelectableTemplateId(parsed.template)
        migrateMessageSize(parsed)
        const grewMessageText = migrateMessageTextDefault(
          parsed,
          messageTextMigration()
        )
        // Extended UI mode is temporarily disabled — force every stored
        // preference back to simple regardless of what the user last had.
        // When extended lands again, remove this coercion.
        const merged = {
          ...DEFAULTS,
          ...parsed,
          chatUiStyle: "simple" as const,
          composerStyle: normalizeComposerStyle(parsed.composerStyle),
        }
        set(merged)
        applyToDOM(merged)
        if (grewMessageText) saveSnapshot(merged)
      }
      markMessageTextDefaultMigrated()
    } catch {
      console.warn("Failed to load appearance settings from localStorage")
    }
  },

  reset: () => {
    set(DEFAULTS)
    // applyToDOM re-applies the default template's colors and mode too.
    applyToDOM(DEFAULTS)
    try {
      localStorage.removeItem(STORAGE_KEY)
    } catch {
      /* Expected: localStorage may be unavailable (incognito) */
    }
  },

  exportSettings: () => {
    return JSON.stringify(toSnapshot(get() as AppearanceState), null, 2)
  },

  importSettings: (json: string) => {
    let parsed: unknown
    try {
      parsed = JSON.parse(json)
    } catch {
      return false
    }
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return false
    }
    const source = { ...(parsed as Record<string, unknown>) }
    migrateMessageSize(source)
    // Take only known settings whose value has the expected type, so a
    // pasted object can't put junk into the store.
    const defaults = DEFAULTS as unknown as Record<string, unknown>
    const picked = Object.fromEntries(
      Object.entries(source).filter(
        ([key, value]) =>
          key in defaults && typeof value === typeof defaults[key]
      )
    )
    if (Object.keys(picked).length === 0) return false
    const merged: AppearanceSnapshot = {
      ...DEFAULTS,
      ...(picked as Partial<AppearanceSnapshot>),
      template: normalizeSelectableTemplateId(
        typeof picked.template === "string" ? picked.template : undefined
      ),
      chatUiStyle: "simple",
      composerStyle: normalizeComposerStyle(picked.composerStyle),
    }
    set(merged)
    applyToDOM(merged)
    saveSnapshot(merged)
    return true
  },
}))
