import { projectSteps } from "./workspace-data"
import { useState, type ReactNode } from "react"
import { DialogDescription, DialogTitle } from "@/components/ui/dialog"
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs"
import { Activity } from "./activity"
import { AgentLoop } from "./loop"
import { AgentQueue } from "./queue"
import { Planner, RunCard } from "./plan"
import { agentViews, showAgents, useDemo } from "./demo"

export function AgentDesk({ overview }: { overview: ReactNode }) {
  const project = useDemo((s) => s.projectPlan)
  const view = useDemo((s) => s.agentView)
  const [run, prepare] = useState<{ labels: string[] | null; id: number }>({
    labels: null,
    id: 0,
  })
  return (
    <>
      <DialogTitle>Agents</DialogTitle>
      <DialogDescription>Pulse · Demo workspace</DialogDescription>
      <Tabs
        value={view}
        onValueChange={(name) => {
          const target = agentViews.find((v) => v === name)
          if (target) showAgents(target)
        }}
      >
        <TabsList>
          {agentViews.map((name) => (
            <TabsTrigger key={name} value={name}>
              {name}
            </TabsTrigger>
          ))}
        </TabsList>
        <TabsContent value="Loop">
          <AgentLoop />
        </TabsContent>
        <TabsContent value="Activity">
          <Activity />
        </TabsContent>
        <TabsContent value="Queue">
          <AgentQueue />
        </TabsContent>
        <TabsContent forceMount value="Plan">
          <Planner
            title={project?.title}
            initialSteps={project ? [...projectSteps(project)] : undefined}
            onRun={(labels) => prepare({ labels, id: run.id + 1 })}
          />
        </TabsContent>
        <TabsContent forceMount value="Run">
          <RunCard
            title={project?.title}
            key={run.id}
            plan={run.labels}
            visible={view === "Run"}
          />
        </TabsContent>
        <TabsContent value="Overview">{overview}</TabsContent>
      </Tabs>
    </>
  )
}
