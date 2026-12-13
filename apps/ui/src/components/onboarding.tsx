import { lazy, Suspense, useEffect } from "react"
import { cn } from "@/lib/utils"
import { Button } from "@/components/ui/button"
import { Progress } from "@/components/ui/progress"
import { assetUrl } from "@/lib/asset-url"
import { useOnboardingStore } from "@/lib/onboarding-store"
import { CheckIcon } from "lucide-react"
import { STEPS } from "./onboarding/shared"

// All onboarding steps load on demand so returning users pay zero parse cost.
const WelcomeStep = lazy(() =>
  import("./onboarding/step-welcome").then((module) => ({
    default: module.WelcomeStep,
  }))
)
const AppearanceStep = lazy(() =>
  import("./onboarding/step-appearance").then((module) => ({
    default: module.AppearanceStep,
  }))
)
const MarketplaceStep = lazy(() =>
  import("./onboarding/step-marketplace").then((module) => ({
    default: module.MarketplaceStep,
  }))
)
const ImportStep = lazy(() =>
  import("./onboarding/step-import").then((module) => ({
    default: module.ImportStep,
  }))
)
const DetectStep = lazy(() =>
  import("./onboarding/step-detect").then((module) => ({
    default: module.DetectStep,
  }))
)
const ConversationsStep = lazy(() =>
  import("./onboarding/step-conversations").then((module) => ({
    default: module.ConversationsStep,
  }))
)
const DoneStep = lazy(() =>
  import("./onboarding/step-done").then((module) => ({
    default: module.DoneStep,
  }))
)

export function Onboarding() {
  const { step, done, checked, checkDone } = useOnboardingStore()

  useEffect(() => {
    checkDone()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  if (!checked || done) return null

  return (
    <div
      data-setup-step={step}
      className="fixed inset-0 z-[200] flex flex-col bg-sidebar text-sidebar-foreground"
    >
      {/* Header */}
      <div className="flex shrink-0 items-center gap-3 border-b border-sidebar-border px-5 py-3">
        <img src={assetUrl("favicon.svg")} alt="" className="size-5" />
        <span className="text-sm font-semibold">Setup</span>
        <div className="flex-1" />
        <div className="flex items-center gap-1.5">
          {STEPS.map((label, i) => (
            <div key={label} className="flex items-center gap-1.5">
              <div
                className={cn(
                  "flex size-5 items-center justify-center rounded-full text-[9px] font-bold transition-colors",
                  i < step
                    ? "bg-primary text-primary-foreground"
                    : i === step
                      ? "bg-primary text-primary-foreground"
                      : "bg-sidebar-accent text-muted-foreground"
                )}
              >
                {i < step ? <CheckIcon className="size-2.5" /> : i + 1}
              </div>
              {i < STEPS.length - 1 && (
                <div
                  className={cn(
                    "h-px w-3",
                    i < step ? "bg-primary" : "bg-sidebar-border"
                  )}
                />
              )}
            </div>
          ))}
        </div>
        <div className="flex-1" />
        <Button
          variant="ghost"
          size="sm"
          className="text-xs text-muted-foreground"
          onClick={() => useOnboardingStore.getState().complete()}
        >
          Skip
        </Button>
      </div>

      <Progress
        value={(step / (STEPS.length - 1)) * 100}
        className="h-0.5 rounded-none [&>div]:transition-all [&>div]:duration-500"
      />

      {/* Content */}
      <div className="flex flex-1 items-center justify-center overflow-y-auto p-6">
        <Suspense fallback={null}>
          {step === 0 && <WelcomeStep />}
          {step === 1 && <AppearanceStep />}
          {step === 2 && <MarketplaceStep />}
          {step === 3 && <ImportStep />}
          {step === 4 && <DetectStep />}
          {step === 5 && <ConversationsStep />}
          {step === 6 && <DoneStep />}
        </Suspense>
      </div>
    </div>
  )
}
