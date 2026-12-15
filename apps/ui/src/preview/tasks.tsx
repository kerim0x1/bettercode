import { useState } from "react"
import {
  CalendarClock,
  Check,
  CircleCheck,
  GitPullRequest,
  Play,
  ArrowUpRight,
} from "lucide-react"
import { Button } from "@/components/ui/button"
import { Switch } from "@/components/ui/switch"
import { openPanel, selectChat } from "./demo"

const tasks = [
  ["Daily usage digest", "Every day at 9:00 AM"],
  ["Check chart performance", "Mondays at 10:30 AM"],
  ["Review pending changes", "Weekdays at 5:00 PM"],
] as const
const requests = [
  ["Build the analytics dashboard", "128", 0],
  ["Improve keyboard navigation", "126", 1],
  ["Fix timezone offsets", "122", 4],
] as const

export function DemoTasks({ schedule }: { schedule: boolean }) {
  const [paused, set] = useState<number[]>([2])
  const [ran, finish] = useState<number[]>([])
  return (
    <div className="demo-task-list">
      {schedule
        ? tasks.map(([name, time], i) => {
            const enabled = !paused.includes(i)
            return (
              <div key={name}>
                <CalendarClock />
                <span className="menu-copy">
                  {name}
                  <small>
                    {ran.includes(i)
                      ? "Demo run completed"
                      : enabled
                        ? time
                        : "Paused"}
                  </small>
                </span>
                <Button
                  variant="ghost"
                  size="icon-sm"
                  aria-label={"Run " + name}
                  title="Run demo"
                  disabled={!enabled || ran.includes(i)}
                  onClick={() => finish([...ran, i])}
                >
                  {ran.includes(i) ? <Check /> : <Play />}
                </Button>
                <Switch
                  aria-label={name}
                  checked={enabled}
                  onCheckedChange={(v) => {
                    set(v ? paused.filter((x) => x !== i) : [...paused, i])
                    finish(ran.filter((x) => x !== i))
                  }}
                />
              </div>
            )
          })
        : requests.map(([name, num, id]) => (
            <button
              key={num}
              onClick={() => {
                selectChat(id)
                openPanel("Changes")
              }}
            >
              <GitPullRequest />
              <span className="menu-copy">
                {name}
                <small>#{num} · Pulse</small>
              </span>
              <CircleCheck />
              <ArrowUpRight />
            </button>
          ))}
    </div>
  )
}
