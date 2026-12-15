import { ChevronLeftIcon, ChevronRightIcon, ImportIcon } from "lucide-react"
import { ConversationImportPicker } from "@/components/conversation-import/conversation-import-picker"
import { Button } from "@/components/ui/button"
import { Spinner } from "@/components/ui/spinner"
import { useConversationImport } from "@/hooks/use-conversation-import"
import { useOnboardingStore } from "@/lib/onboarding-store"
import { StepHeader } from "./shared"

/**
 * "Bring your conversations": after the CLI check, offers the local
 * chats on this computer for import. Nothing is selected at
 * first; Next or Skip moves on without importing.
 */
export function ConversationsStep() {
  const { nextStep, prevStep } = useOnboardingStore()
  const state = useConversationImport()
  const count = state.selectedCount

  return (
    <div className="my-auto w-full max-w-2xl">
      <StepHeader
        title="Bring your conversations"
        description="Copy local chats from T3 Code, Codex and Claude Code into their original projects. Your history stays in place."
      />

      <ConversationImportPicker
        state={state}
        listClassName="max-h-[min(40dvh,400px)]"
      />

      <div className="mt-5 flex flex-wrap items-center gap-2">
        <Button
          variant="outline"
          size="sm"
          disabled={state.importing}
          onClick={prevStep}
        >
          <ChevronLeftIcon className="mr-1 size-3.5" />
          Back
        </Button>
        <div className="flex-1" />
        {count > 0 ? (
          <>
            <Button
              variant="ghost"
              size="sm"
              disabled={state.importing}
              onClick={nextStep}
            >
              Skip
            </Button>
            <Button
              size="sm"
              className="gap-1.5"
              disabled={state.importing || state.loading}
              aria-busy={state.importing || undefined}
              onClick={() => void state.runImport()}
            >
              {state.importing ? (
                <Spinner className="size-3.5 motion-reduce:animate-none" />
              ) : (
                <ImportIcon className="size-3.5" aria-hidden="true" />
              )}
              {`Import ${count} ${count === 1 ? "chat" : "chats"}`}
            </Button>
          </>
        ) : (
          <Button
            size="sm"
            className="gap-1"
            disabled={state.importing}
            onClick={nextStep}
          >
            Next <ChevronRightIcon className="size-3.5" />
          </Button>
        )}
      </div>
    </div>
  )
}
