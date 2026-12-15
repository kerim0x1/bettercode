import { ReviewDialog } from "./changes"
import { Agents } from "./agent-summary"
import { AgentDesk } from "./agents"
import { DemoTasks } from "./tasks"
import { useState } from "react"
import {
  Archive,
  ArrowUpRight,
  MessageSquare,
  Search,
  Undo2,
} from "lucide-react"
import {
  Dialog,
  DialogContent,
  DialogTitle,
  DialogDescription,
} from "@/components/ui/dialog"
import { Button } from "@/components/ui/button"

import { selectChat, showOverlay, toggleArchive, useDemo } from "./demo"

function FindChats({
  archived,
  realSearch,
}: {
  archived: boolean
  realSearch: () => void
}) {
  const [term, set] = useState("")
  const data = useDemo()
  const entries = data.examples
    .map((e, i) => ({ ...e, i }))
    .filter(
      (e) =>
        data.archived.includes(e.i) === archived &&
        (e.title + " " + e.prompt).toLowerCase().includes(term.toLowerCase())
    )
  return (
    <div className="sample-results">
      <label>
        <Search />
        <input
          autoFocus
          aria-label="Find chats"
          placeholder="Find a conversation…"
          value={term}
          onChange={(event) => set(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter" && !archived && entries[0])
              selectChat(entries[0].i)
          }}
        />
      </label>
      {entries.map(({ title, i, time }) => (
        <button
          key={i}
          onClick={() => (archived ? toggleArchive(i) : selectChat(i))}
        >
          {archived ? <Archive /> : <MessageSquare />}
          {title}
          {archived ? (
            <span>
              Restore <Undo2 />
            </span>
          ) : (
            <span>{time}</span>
          )}
        </button>
      ))}
      {entries.length === 0 && (
        <p>{archived && !term ? "No archived chats" : "No matches"}</p>
      )}
      {!archived && (
        <Button
          variant="ghost"
          onClick={() => {
            showOverlay(null)
            realSearch()
          }}
        >
          Search workspace chats <ArrowUpRight />
        </Button>
      )}
    </div>
  )
}
export function DemoDialogs({ realSearch }: { realSearch: () => void }) {
  const kind = useDemo((s) => s.overlay)
  const tasks = kind === "Scheduled" || kind === "Pull requests"
  return (
    <Dialog
      open={kind !== null}
      onOpenChange={(open) => {
        if (!open) showOverlay(null)
      }}
    >
      <DialogContent
        className="preview-dialog"
        data-review={kind === "Review" ? true : undefined}
        data-agent-desk={kind === "Agents" ? true : undefined}
      >
        {kind === "Review" ? (
          <ReviewDialog />
        ) : kind === "Agents" ? (
          <AgentDesk overview={<Agents />} />
        ) : (
          <>
            <DialogTitle>
              {tasks
                ? kind
                : kind === "Search"
                  ? "Search chats"
                  : "Archived chats"}
            </DialogTitle>
            <DialogDescription>Pulse · Demo workspace</DialogDescription>
            {tasks ? (
              <DemoTasks schedule={kind === "Scheduled"} />
            ) : (
              <FindChats
                archived={kind === "Archived"}
                realSearch={realSearch}
              />
            )}
          </>
        )}
      </DialogContent>
    </Dialog>
  )
}
