import { useState, type ReactNode } from "react"
import type { LucideIcon } from "lucide-react"
import {
  ToolCallCard,
  ToolCallGroup,
  ToolCodeSection,
} from "./affect/tool-call-card"

export type SampleCall = {
  tool: string
  name: string
  icon: LucideIcon
  seconds: string
  input: unknown
  output: unknown
  preview?: ReactNode
}

export function SampleToolCalls({
  tools,
  time,
  completed = tools.length,
  paused = false,
  action,
}: {
  tools: SampleCall[]
  time: string
  completed?: number
  paused?: boolean
  action?: ReactNode
}) {
  const [open, setOpen] = useState(false)
  const [selected, select] = useState<string>()
  const pending = completed < tools.length
  const label = !pending
    ? "Used " + tools.length + " tools"
    : paused
      ? "Paused · " + completed + " of " + tools.length + " tools"
      : "Running " + tools.length + " tools in parallel"
  return (
    <div className="demo-tools">
      <ToolCallGroup
        label={label}
        title={label}
        open={open}
        onOpenChange={setOpen}
        running={pending && !paused}
        failed={0}
        time={pending ? null : time + "s"}
        icons={tools.slice(-3).map(({ icon: Icon, name }) => (
          <Icon key={name} />
        ))}
      >
        {tools.map(
          ({ tool, name, icon: Icon, seconds, output, input, preview }, i) => {
            const done = i < completed
            return (
              <ToolCallCard
                key={name}
                name={tool}
                icon={<Icon />}
                summary={name}
                status={done ? "success" : paused ? "incomplete" : "running"}
                title={name}
                time={done ? seconds + "s" : null}
                open={name === selected}
                onOpenChange={(next) => select(next ? name : undefined)}
                args={input}
              >
                {done ? (
                  (preview ?? <ToolCodeSection label="Result" value={output} />)
                ) : (
                  <p className="ui-tcl__pending">
                    Waiting for the sample result.
                  </p>
                )}
              </ToolCallCard>
            )
          }
        )}
      </ToolCallGroup>
      {action}
    </div>
  )
}
