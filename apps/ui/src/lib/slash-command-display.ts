/**
 * How a slash command shows up in the composer's command menu: its icon and
 * its description split into what it does and how to type it.
 *
 * Icons come from whole words of the command, never from substrings: a
 * substring match once gave `/model-previous` the pull request icon because
 * "previous" contains "pr". Built-in ids are looked up exactly first, then
 * by their words; provider and project commands are matched by the words of
 * their name, since their ids carry a `provider-` or `project-` prefix.
 */

import {
  ActivityIcon,
  ArchiveIcon,
  ArchiveRestoreIcon,
  ArrowDownIcon,
  ArrowDownToLineIcon,
  ArrowDownUpIcon,
  ArrowUpIcon,
  ArrowUpToLineIcon,
  AtSignIcon,
  BanIcon,
  BellIcon,
  BookOpenIcon,
  BotIcon,
  BotMessageSquareIcon,
  BoxIcon,
  BracesIcon,
  BrainIcon,
  BugIcon,
  Building2Icon,
  ChartColumnIcon,
  CheckCheckIcon,
  CheckIcon,
  ChevronDownIcon,
  ChevronUpIcon,
  ChevronsDownIcon,
  ChevronsUpIcon,
  CircleAlertIcon,
  CircleArrowUpIcon,
  CircleHelpIcon,
  CircleStopIcon,
  ClipboardIcon,
  ClipboardListIcon,
  ClipboardPasteIcon,
  ClockIcon,
  CommandIcon,
  CopyIcon,
  DownloadIcon,
  EraserIcon,
  EyeOffIcon,
  FileIcon,
  FilePenIcon,
  FileSearchIcon,
  FileTextIcon,
  FilmIcon,
  FlaskConicalIcon,
  FoldVerticalIcon,
  FolderIcon,
  FolderInputIcon,
  FolderTreeIcon,
  FunnelIcon,
  GaugeIcon,
  GitBranchIcon,
  GitBranchPlusIcon,
  GitCommitVerticalIcon,
  GitCompareIcon,
  GitForkIcon,
  GitMergeIcon,
  GitPullRequestIcon,
  HammerIcon,
  HistoryIcon,
  InboxIcon,
  InfoIcon,
  KeyRoundIcon,
  KeyboardIcon,
  LanguagesIcon,
  LayersIcon,
  LibraryIcon,
  LightbulbIcon,
  Link2OffIcon,
  LinkIcon,
  LoaderCircleIcon,
  LockIcon,
  LogOutIcon,
  MemoryStickIcon,
  MessageCircleQuestionIcon,
  MessagesSquareIcon,
  NewspaperIcon,
  NotebookPenIcon,
  PaletteIcon,
  PanelLeftIcon,
  PanelRightIcon,
  PaperclipIcon,
  PencilLineIcon,
  PinIcon,
  PlugIcon,
  PuzzleIcon,
  RadioIcon,
  Redo2Icon,
  RepeatIcon,
  ReplyIcon,
  RocketIcon,
  RotateCcwIcon,
  Rows3Icon,
  SaveIcon,
  ScanSearchIcon,
  ScrollTextIcon,
  SearchIcon,
  SendIcon,
  ServerIcon,
  SettingsIcon,
  Share2Icon,
  ShieldCheckIcon,
  SmartphoneIcon,
  SparklesIcon,
  SquarePenIcon,
  SquareSlashIcon,
  SquareTerminalIcon,
  StarIcon,
  StethoscopeIcon,
  SunMoonIcon,
  TargetIcon,
  TextCursorInputIcon,
  TextSelectIcon,
  Trash2Icon,
  TypeIcon,
  Undo2Icon,
  UploadIcon,
  WandSparklesIcon,
  WebhookIcon,
  WrapTextIcon,
  WrenchIcon,
  XIcon,
  ZapIcon,
  type LucideIcon,
} from "lucide-react"
import type { SlashCommand } from "@/lib/slash-command-catalog"

/** Built-in ids whose words alone would pick the wrong icon or none. */
const BUILTIN_ICONS: Record<string, LucideIcon> = {
  "command-palette": CommandIcon,
  commands: SquareSlashIcon,
  help: CircleHelpIcon,
  new: SquarePenIcon,
  init: FileTextIcon,
  "review-toggle": PanelRightIcon,
  "merge-back": GitMergeIcon,
  "quick-switch": PinIcon,
  "unarchive-session": ArchiveRestoreIcon,
  unshare: Link2OffIcon,
  timeline: GitCommitVerticalIcon,
  events: ActivityIcon,
  context: LayersIcon,
  "prompt-clear": EraserIcon,
  "prompt-paste": ClipboardPasteIcon,
  "prompt-submit": SendIcon,
  "input-actions": KeyboardIcon,
  "first-message": ArrowUpToLineIcon,
  "last-message": ArrowDownToLineIcon,
  "last-user-message": ArrowDownToLineIcon,
  "next-message": ArrowDownIcon,
  "previous-message": ArrowUpIcon,
  "page-up": ChevronsUpIcon,
  "half-page-up": ChevronsUpIcon,
  "page-down": ChevronsDownIcon,
  "half-page-down": ChevronsDownIcon,
  "line-up": ChevronUpIcon,
  "line-down": ChevronDownIcon,
  open: FileSearchIcon,
  close: XIcon,
  "editor-context-clear": EraserIcon,
  "add-selection": TextSelectIcon,
  "file-tree-toggle": FolderTreeIcon,
  warp: FolderInputIcon,
  "workspace-new": GitBranchPlusIcon,
  "workspace-reset": RotateCcwIcon,
  plan: ClipboardListIcon,
  ask: MessageCircleQuestionIcon,
  default: BotMessageSquareIcon,
  "input-focus": TextCursorInputIcon,
  "session-status": InfoIcon,
  remote: SmartphoneIcon,
  org: Building2Icon,
  "theme-mode": SunMoonIcon,
  "theme-mode-lock": LockIcon,
  references: LinkIcon,
  lsp: BracesIcon,
  approve: CheckIcon,
  answer: ReplyIcon,
  "reject-question": BanIcon,
  keybinds: KeyboardIcon,
  "app-log": NotebookPenIcon,
  "heap-snapshot": MemoryStickIcon,
  animations: FilmIcon,
  "file-context": FileIcon,
  "paste-summary": ClipboardIcon,
  "session-directory-filter": FunnelIcon,
  "terminal-font": TypeIcon,
  catalog: LibraryIcon,
  streaming: RadioIcon,
  "session-progress": LoaderCircleIcon,
  "shell-expanded": SquareTerminalIcon,
  "edit-expanded": FilePenIcon,
  scrollbar: ArrowDownUpIcon,
  diffwrap: WrapTextIcon,
  confirmations: CircleAlertIcon,
  autoaccept: CheckCheckIcon,
  density: Rows3Icon,
}

/**
 * Word → icon, checked in order, so a specific action ("delete", "copy")
 * beats the thing it acts on and the thing beats a generic step ("next").
 */
const WORD_ICONS: [words: string[], icon: LucideIcon][] = [
  [["goal"], TargetIcon],
  [["favorite", "favorites"], StarIcon],
  [["delete", "remove", "rm"], Trash2Icon],
  [["unarchive", "restore"], ArchiveRestoreIcon],
  [["archive", "archives"], ArchiveIcon],
  [["undo", "rewind"], Undo2Icon],
  [["redo"], Redo2Icon],
  [["interrupt", "stop", "cancel", "abort"], CircleStopIcon],
  [["copy"], CopyIcon],
  [["export"], DownloadIcon],
  [["import"], UploadIcon],
  [["share"], Share2Icon],
  [["rename"], PencilLineIcon],
  [["clear", "reset"], EraserIcon],
  [["compact", "compaction", "compress", "summarize"], FoldVerticalIcon],
  [["pr", "pull", "github"], GitPullRequestIcon],
  [["review"], ScanSearchIcon],
  [["diff"], GitCompareIcon],
  [["fork", "parent", "child", "children", "sibling"], GitForkIcon],
  [["merge"], GitMergeIcon],
  [["vcs", "git", "branch", "worktree", "workspace", "commit"], GitBranchIcon],
  [["fast", "fastmode", "ultrafast"], ZapIcon],
  [["model", "models", "variant", "variants"], BoxIcon],
  [["agent", "agents", "subagent", "subagents"], BotIcon],
  [["mode"], RepeatIcon],
  [["mcp", "mcps"], PlugIcon],
  [["skill", "skills"], SparklesIcon],
  [["plugin", "plugins"], PuzzleIcon],
  [["hook", "hooks"], WebhookIcon],
  [["tool", "tools"], WrenchIcon],
  [["pin", "pins"], PinIcon],
  [["stash", "stashes"], InboxIcon],
  [["session", "sessions", "resume", "history", "continue"], HistoryIcon],
  [["message", "messages", "chat", "chats"], MessagesSquareIcon],
  [
    ["permission", "permissions", "approval", "approvals", "security"],
    ShieldCheckIcon,
  ],
  [["deny", "reject"], BanIcon],
  [["question", "questions", "ask"], MessageCircleQuestionIcon],
  [["todo", "todos", "task", "tasks", "plan"], ClipboardListIcon],
  [["debug", "bug", "bugs"], BugIcon],
  [["doctor", "health"], StethoscopeIcon],
  [["find", "search", "grep"], SearchIcon],
  [["stats", "insights"], ChartColumnIcon],
  [["usage", "cost", "limits", "quota"], GaugeIcon],
  [["docs", "doc", "documentation"], BookOpenIcon],
  [["help"], CircleHelpIcon],
  [["tips", "tip"], LightbulbIcon],
  [["release", "changelog", "news"], NewspaperIcon],
  [["upgrade", "update"], CircleArrowUpIcon],
  [["settings", "config", "configure", "preferences"], SettingsIcon],
  [["provider", "providers", "server", "serve"], ServerIcon],
  [["login", "auth", "connect", "token", "key"], KeyRoundIcon],
  [["logout", "exit", "quit"], LogOutIcon],
  [["theme", "themes", "appearance", "color", "colors"], PaletteIcon],
  [["rules", "instructions", "memory", "prompt", "prompts"], ScrollTextIcon],
  [["format", "formatter", "formatters", "lint", "fix"], WandSparklesIcon],
  [["test", "tests"], FlaskConicalIcon],
  [["build"], HammerIcon],
  [["deploy", "ship"], RocketIcon],
  [["mention"], AtSignIcon],
  [["attachment", "attachments", "file", "files"], PaperclipIcon],
  [
    ["terminal", "console", "shell", "tui", "cli", "run", "betterc0de"],
    SquareTerminalIcon,
  ],
  [["vim", "keys", "keyboard"], KeyboardIcon],
  [["language", "languages", "locale"], LanguagesIcon],
  [["notification", "notifications", "notify"], BellIcon],
  [["status", "info"], InfoIcon],
  [["thinking", "reasoning", "think"], BrainIcon],
  [["timestamps", "time"], ClockIcon],
  [["conceal", "hide"], EyeOffIcon],
  [["autosave", "save"], SaveIcon],
  [["sidebar"], PanelLeftIcon],
  [["project", "projects", "dir", "folder"], FolderIcon],
  [["init"], FileTextIcon],
  [["context"], LayersIcon],
  [["new"], SquarePenIcon],
]

function wordsOf(text: string): string[] {
  return text
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean)
}

function iconForWords(words: string[]): LucideIcon | null {
  for (const [keys, icon] of WORD_ICONS) {
    if (keys.some((key) => words.includes(key))) return icon
  }
  return null
}

export function slashCommandIcon(
  command: Pick<SlashCommand, "id" | "name" | "category">
): LucideIcon {
  if (command.category === "skill") return SparklesIcon
  if (command.category === "builtin") {
    const exact = BUILTIN_ICONS[command.id]
    if (exact) return exact
    // The compatibility reports read as one family, whatever they cover.
    if (/^betterc0de(-|$)/.test(command.id)) return SquareTerminalIcon
    return iconForWords(wordsOf(command.id)) ?? SquareSlashIcon
  }
  return iconForWords(wordsOf(command.name)) ?? SquareSlashIcon
}

export interface SlashCommandDescription {
  /** What the command does, in one line. */
  summary: string
  /** How to type it with an argument, when the catalog says (`/goal <text>`). */
  usage: string | null
}

/**
 * The catalog writes a usage hint after a middle dot ("Start a goal · /goal
 * <goal text>"). Only a trailing part that starts with "/" or "$" is usage;
 * any other middle dot is part of the description.
 */
export function splitSlashCommandDescription(
  description: string
): SlashCommandDescription {
  const at = description.lastIndexOf(" · ")
  if (at === -1) return { summary: description, usage: null }
  const usage = description.slice(at + 3).trim()
  if (!/^[/$]/.test(usage)) return { summary: description, usage: null }
  return { summary: description.slice(0, at).trim(), usage }
}
