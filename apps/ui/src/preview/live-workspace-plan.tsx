import { useMemo, useState } from "react"
import {
  Check,
  ChevronRight,
  CircleCheck,
  Clock3,
  Copy,
  Expand,
  ListChecks,
  Play,
} from "lucide-react"
import { MessageResponse } from "@/components/ai-elements/message"
import { parsePlan } from "@/components/plan-view"
import { Button } from "@/components/ui/button"
import {
  usePlanStreamingState,
  type PlanEntry,
} from "@/hooks/use-chat-streaming-state"
import { copyText } from "@/lib/clipboard"
import type { SetPlanModalContent } from "@/lib/plan-modal"
import { WorkspacePlaceholder } from "./live-workspace"

interface Props {
  threadId: string | null
  setPlanModalContent: SetPlanModalContent
}

function PlanCard({
  plan,
  number,
  open,
}: {
  plan: PlanEntry
  number: number
  open: () => void
}) {
  const [expanded, setExpanded] = useState(false)
  // Use the modal's parser for Markdown and structured plans. A completed
  // checklist and a request to implement the plan are independent states.
  const { title, steps } = useMemo(() => {
    const parsed = parsePlan(plan.content)
    return {
      title: parsed.title,
      steps: parsed.sections.flatMap((section) => section.steps),
    }
  }, [plan.content])
  const done = steps.filter((step) => step.done).length
  const complete = steps.length > 0 && done === steps.length
  const label = plan.streaming
    ? "Live"
    : plan.implemented
      ? "Implemented"
      : complete
        ? "Completed"
        : "Proposed"
  const Status = complete || plan.implemented ? CircleCheck : ListChecks
  return (
    <section className="project-slab" data-workspace-plan="">
      <header className="plan-status">
        <div data-complete={complete || !!plan.implemented}>
          <Status />
          {label}
          <span>
            {plan.createdAt && !plan.streaming && (
              <>
                <Clock3 />
                <time
                  dateTime={plan.createdAt}
                  title={new Date(plan.createdAt).toLocaleString()}
                >
                  {new Date(plan.createdAt).toLocaleTimeString([], {
                    hour: "2-digit",
                    minute: "2-digit",
                  })}
                </time>
              </>
            )}
            <Button
              size="icon-xs"
              variant="ghost"
              aria-label={`Copy plan #${number}`}
              title="Copy plan"
              onClick={() => void copyText(plan.content)}
            >
              <Copy />
            </Button>
          </span>
        </div>
        <strong>{title === "Plan" ? `Plan #${number}` : title}</strong>
        {steps.length > 0 && (
          <div
            className="step-count"
            aria-label={`${done} of ${steps.length} steps completed`}
          >
            {steps.length > 24 ? (
              <progress
                max={steps.length}
                value={done}
                aria-label="Completed steps"
              />
            ) : (
              steps.map((step, index) => (
                <i key={index} data-done={step.done} />
              ))
            )}
            <span>
              {done} / {steps.length}
            </span>
          </div>
        )}
      </header>
      {steps.length > 0 ? (
        <div className="step-list">
          {(expanded ? steps : steps.slice(0, 5)).map((step, index) => (
            <button
              type="button"
              key={index}
              data-done={step.done}
              onClick={open}
            >
              <span aria-hidden="true">
                {step.done ? <Check /> : index + 1}
              </span>
              <div>
                <small>
                  Step {index + 1}
                  {step.done && " · Done"}
                </small>
                <strong>{step.text}</strong>
              </div>
              <ChevronRight />
            </button>
          ))}
        </div>
      ) : (
        <div className="plan-preview-prose">
          <MessageResponse>{plan.preview}</MessageResponse>
        </div>
      )}
      {steps.length > 5 && (
        <Button
          size="xs"
          variant="ghost"
          className="mt-1 w-full"
          aria-expanded={expanded}
          onClick={() => setExpanded(!expanded)}
        >
          {expanded
            ? "Show fewer steps"
            : `Show ${steps.length - 5} more steps`}
        </Button>
      )}
      <footer>
        <Button size="xs" variant="outline" onClick={open}>
          <Expand /> Open
        </Button>
        <Button size="xs" disabled={plan.implemented} onClick={open}>
          <Play /> {plan.implemented ? "Implemented" : "Implement"}
        </Button>
      </footer>
    </section>
  )
}

export default function LiveWorkspacePlan({
  threadId,
  setPlanModalContent,
}: Props) {
  const { allPlans } = usePlanStreamingState(threadId)
  if (!allPlans.length) {
    return (
      <WorkspacePlaceholder tab="plan">
        Use plan mode in a chat to create an implementation plan.
      </WorkspacePlaceholder>
    )
  }
  return (
    <div className="inspect-panel h-full">
      <div className="desk-heading">
        <h3>
          Implementation {allPlans.length === 1 ? "plan" : "plans"}{" "}
          <small>{allPlans.length}</small>
        </h3>
      </div>
      {allPlans
        .slice()
        .reverse()
        .map((plan, index) => (
          <PlanCard
            key={plan.id}
            plan={plan}
            number={allPlans.length - index}
            open={() =>
              setPlanModalContent({
                threadId,
                content: plan.content,
                sourceProposedPlan: plan.sourceProposedPlan ?? null,
                implemented: plan.implemented ?? false,
                implementedAt: plan.implementedAt ?? null,
                implementationThreadId: plan.implementationThreadId ?? null,
              })
            }
          />
        ))}
    </div>
  )
}
