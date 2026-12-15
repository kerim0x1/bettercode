import { CodeBlock } from "./affect/code-block-clean"
import { ContextMenu } from "./affect/context-menu"
import { useRef, useState } from "react"
import {
  ArrowUpRight,
  Check,
  ChevronRight,
  ChevronsDownUp,
  ChevronsUpDown,
  CircleCheck,
  Copy,
  FileDiff,
  GitBranch,
  Search,
  SearchX,
  X,
} from "lucide-react"
import { Button } from "@/components/ui/button"
import { ProjectFolderIcon } from "@/components/file-tree/project-tree-header"
import { copyText } from "@/lib/clipboard"
import { Delta, FileGlyph } from "./changes"
import {
  openPanel,
  reviewFile,
  stageFiles,
  useDemo,
  type Example,
} from "./demo"
import { projectFiles, type ProjectFile } from "./workspace-data"

function FilePreview({ file }: { file: ProjectFile }) {
  const [copied, setCopied] = useState(false)
  const copy = copied ? "Copied" : "Copy snippet"
  return (
    <>
      <header>
        <FileGlyph name={file.path} />
        <strong className="patch-name" title={file.path}>
          {file.path}
        </strong>
        {file.patch && (
          <button
            className="inspect-change"
            aria-label="View changes"
            title="View changes"
            onClick={() => reviewFile(file.name)}
          >
            <FileDiff />
            <span>View changes</span>
          </button>
        )}
        <Button
          variant="ghost"
          size="icon-xs"
          aria-label={copy}
          title={copy}
          onClick={async () => {
            if (await copyText(file.lines.join("\n"))) {
              setCopied(true)
              setTimeout(() => setCopied(false), 1500)
            }
          }}
        >
          {copied ? <Check /> : <Copy />}
        </Button>
      </header>
      <CodeBlock
        filename={file.path}
        language={file.name.split(".").at(-1)}
        code={file.lines.join("\n")}
        startLine={file.start}
        showLineNumbers
        hideHeader
        copyable={false}
      />
      <footer>
        <span>
          {file.patch ? "Excerpt · " : ""}Lines {file.start}–
          {file.start + file.lines.length - 1}
        </span>
        {!file.patch && (
          <button onClick={() => openPanel("Overview")}>
            Agent overview <ArrowUpRight />
          </button>
        )}
      </footer>
    </>
  )
}

const groups = ["src", "tests", ""]
export function WorkspaceFiles({ chat }: { chat: Example }) {
  const files = projectFiles(chat)
  const focused = useDemo((s) => s.focusedFile)
  const staged = useDemo((s) => s.staged)
  const [selected, select] = useState(focused)
  const [folders, expand] = useState(["src"])
  const [filter, search] = useState("")
  const [changed, limit] = useState(false)
  const preview = useRef<HTMLElement>(null)
  const query = filter.trim().toLowerCase()
  const matches = files.filter(
    (f) => (!changed || f.patch) && f.path.toLowerCase().includes(query)
  )
  const current = matches.find((f) => f.name === selected) ?? matches[0]
  const count = files.filter((f) => f.patch).length
  const toggleLabel = folders.length ? "Collapse folders" : "Expand folders"
  function toggle(folder: string) {
    expand(
      folders.includes(folder)
        ? folders.filter((f) => f !== folder)
        : [...folders, folder]
    )
  }
  return (
    <>
      <div className="desk-heading">
        <h3>
          <ProjectFolderIcon path="Pulse" open /> Pulse{" "}
          <small>{files.length} files</small>
        </h3>
        <button onClick={() => openPanel("Git")}>
          <GitBranch /> feat/{chat.test}
        </button>
      </div>
      <div className="file-tools">
        <label>
          <Search />
          <input
            aria-label="Find a file"
            placeholder="Find a file…"
            value={filter}
            onChange={(e) => {
              search(e.target.value)
              if (e.target.value) expand(groups.slice(0, -1))
            }}
            onKeyDown={(e) => {
              if (e.key === "Escape") search("")
            }}
          />
          {filter && (
            <button aria-label="Clear file search" onClick={() => search("")}>
              <X />
            </button>
          )}
        </label>
        <Button
          variant="outline"
          size="sm"
          title="Changed files only"
          aria-label="Changed files only"
          aria-pressed={changed}
          onClick={() => {
            limit(!changed)
            if (!changed) expand(["src"])
          }}
        >
          <FileDiff />
          <span>Changed</span> {count}
        </Button>
        <Button
          variant="ghost"
          size="icon-xs"
          title={toggleLabel}
          aria-label={toggleLabel}
          onClick={() => expand(folders.length ? [] : groups.slice(0, -1))}
        >
          {folders.length ? <ChevronsDownUp /> : <ChevronsUpDown />}
        </Button>
      </div>
      <div className="project-tree">
        {groups.map((group) => {
          const items = matches.filter((f) =>
            group ? f.path.startsWith(group + "/") : !f.path.includes("/")
          )
          if (!items.length) return null
          const open = folders.includes(group)
          return (
            <div key={group}>
              {group && (
                <button
                  className="folder-row"
                  aria-expanded={open}
                  onClick={() => toggle(group)}
                >
                  <ChevronRight />
                  <FileGlyph name={group} folder expanded={open} size={18} />
                  {group}
                  <small>{items.length}</small>
                </button>
              )}
              {(!group || open) && (
                <div className={group ? "tree-children" : undefined}>
                  {items.map((file) => (
                    <ContextMenu
                      key={file.path}
                      title={file.name}
                      items={[
                        {
                          label: "Open preview",
                          icon: <FileGlyph name={file.path} />,
                          onSelect: () => select(file.name),
                        },
                        ...(file.patch
                          ? [
                              {
                                label: "View changes",
                                icon: <FileDiff />,
                                onSelect: () => reviewFile(file.name),
                              },
                              {
                                label: staged.includes(file.path)
                                  ? "Unstage file"
                                  : "Stage file",
                                icon: <GitBranch />,
                                onSelect: () =>
                                  stageFiles(
                                    [file.path],
                                    !staged.includes(file.path)
                                  ),
                              },
                            ]
                          : []),
                        {
                          label: "Copy path",
                          divider: true,
                          icon: <Copy />,
                          onSelect: () => {
                            void copyText(file.path)
                          },
                        },
                        {
                          label: "Copy snippet",
                          onSelect: () => {
                            void copyText(file.lines.join("\n"))
                          },
                        },
                      ]}
                    >
                      <button
                        aria-pressed={file === current}
                        onClick={() => {
                          select(file.name)
                          requestAnimationFrame(() =>
                            preview.current?.scrollIntoView({
                              block: "nearest",
                            })
                          )
                        }}
                      >
                        <FileGlyph name={file.path} />
                        <span className="patch-name" title={file.path}>
                          {file.name}
                        </span>
                        {staged.includes(file.path) && (
                          <CircleCheck aria-label="Staged" />
                        )}
                        {file.patch && <Delta {...file.patch} />}
                      </button>
                    </ContextMenu>
                  ))}
                </div>
              )}
            </div>
          )
        })}
        {!current && (
          <div className="tree-empty">
            <SearchX /> No matching files{" "}
            <button
              onClick={() => {
                search("")
                limit(false)
              }}
            >
              Clear filters
            </button>
          </div>
        )}
      </div>
      {current && (
        <section className="file-preview" ref={preview}>
          <FilePreview key={current.path} file={current} />
        </section>
      )}
    </>
  )
}
