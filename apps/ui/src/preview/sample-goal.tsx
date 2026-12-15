import type { ThreadGoal } from "@betterc0de/schema"
import { ThreadGoalView } from "@/components/chat/thread-goal-card"
import { useLiveElapsedMs } from "@/components/chat/live-elapsed-time"
import { formatDuration } from "@/lib/format-duration"
import { useDemo, useSampleId } from "./demo"

// Only the explicit browser sample owns this state. Commands never go to
// a provider or to an actual thread, including from another split pane.
function updateSampleGoal(
  goal: ThreadGoal,
  text: string
): ThreadGoal | undefined {
  if (text === "/goal clear") return undefined
  const now = Date.now()
  const objective = text.startsWith("/goal edit ") ? text.slice(11).trim() : ""
  const active = text === "/goal resume"
  const seconds =
    goal.status === "active" ? Math.floor((now - goal.updatedAt) / 1000) : 0
  return {
    ...goal,
    objective: objective || goal.objective,
    status: active ? "active" : "paused",
    timeUsedSeconds: (goal.timeUsedSeconds ?? 0) + seconds,
    updatedAt: now,
    lastReason: active
      ? "Running a demo turn."
      : objective
        ? "Resume to try the updated goal."
        : "Demo turn paused.",
  }
}

export function SampleGoal() {
  const id = useSampleId()
  const goal = useDemo((s) => (id === null ? undefined : s.examples[id]?.goal))
  const running = goal?.status === "active"
  const elapsed = useLiveElapsedMs(goal?.updatedAt, running, 1000)
  if (id === null || !goal) return null
  return (
    <ThreadGoalView
      key={id}
      goal={goal}
      running={running}
      runningFor={
        elapsed === null
          ? null
          : elapsed < 1000
            ? "0s"
            : formatDuration(elapsed).replace(/\.0s$/, "s")
      }
      onCommand={(text) => {
        useDemo.setState(({ examples }) => ({
          examples: examples.map((example, i) =>
            i === id && example.goal
              ? { ...example, goal: updateSampleGoal(example.goal, text) }
              : example
          ),
        }))
      }}
    />
  )
}
