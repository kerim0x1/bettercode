import * as React from "react"
import {
  CircleAlertIcon,
  CircleHelpIcon,
  XIcon,
  type LucideIcon,
} from "lucide-react"

import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog"
import { Button } from "@/components/ui/button"
import { ActionHeading, focusScrollableDetails } from "./action-heading"

export interface ConfirmOptions {
  icon?: LucideIcon
  title: string
  description?: string
  /** Show a visual preview below the title and move the icon to the action. */
  preview?: React.ReactNode
  confirmLabel?: string
  cancelLabel?: string
  destructive?: boolean
}

type ConfirmFn = (options: ConfirmOptions) => Promise<boolean>

const ConfirmContext = React.createContext<ConfirmFn | undefined>(undefined)

interface PendingConfirm {
  options: ConfirmOptions
  resolve: ((value: boolean) => void) | null
}

/**
 * Promise-based imperative confirm over AlertDialog. Replacement for
 * `window.confirm` at async call sites; the existing prop-drilled
 * `ConfirmActionDialog` stays for its current callers.
 */
export function ConfirmProvider({ children }: { children: React.ReactNode }) {
  const [pending, setPending] = React.useState<PendingConfirm | null>(null)

  const confirm = React.useCallback<ConfirmFn>((options) => {
    return new Promise<boolean>((resolve) => {
      setPending((prev) => {
        // A second confirm while one is open settles the first as cancelled.
        prev?.resolve?.(false)
        return { options, resolve }
      })
    })
  }, [])

  const settle = React.useCallback((value: boolean) => {
    setPending((prev) => {
      if (!prev?.resolve) return prev
      prev.resolve(value)
      // Radix keeps the content mounted for its exit animation. Preserve its
      // size and text until focus returns, even when motion is disabled.
      return { options: prev.options, resolve: null }
    })
  }, [])

  const preview = pending?.options.preview
  const ActionIcon = preview ? pending?.options.icon : undefined
  return (
    <ConfirmContext.Provider value={confirm}>
      {children}
      <AlertDialog
        open={!!pending?.resolve}
        onOpenChange={(open) => {
          if (!open) settle(false)
        }}
      >
        <AlertDialogContent
          onCloseAutoFocus={() =>
            setPending((prev) => (prev?.resolve ? prev : null))
          }
          data-confirm-preview={preview ? "" : undefined}
          data-action-dialog={
            pending?.options.destructive ? "danger" : "neutral"
          }
        >
          <AlertDialogHeader ref={focusScrollableDetails} data-action-body="">
            {preview ? (
              <>
                <div className="flex items-center justify-between gap-3">
                  <AlertDialogTitle className="font-sans text-[1.0625rem] leading-snug font-semibold">
                    {pending?.options.title}
                  </AlertDialogTitle>
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    data-preview-close=""
                    className="relative -my-1 -me-1.5 rounded-lg text-muted-foreground hover:text-foreground"
                    aria-label="Close"
                    onClick={() => settle(false)}
                  >
                    <XIcon />
                  </Button>
                </div>
                <AlertDialogDescription asChild>
                  <div className="grid min-w-0 gap-4 text-[0.8125rem] leading-relaxed">
                    {preview}
                    {pending?.options.description}
                  </div>
                </AlertDialogDescription>
              </>
            ) : (
              <ActionHeading
                icon={
                  pending?.options.icon ??
                  (pending?.options.destructive
                    ? CircleAlertIcon
                    : CircleHelpIcon)
                }
              >
                <AlertDialogTitle>{pending?.options.title}</AlertDialogTitle>
                <AlertDialogDescription
                  className={
                    pending?.options.description ? undefined : "sr-only"
                  }
                >
                  {pending?.options.description}
                </AlertDialogDescription>
              </ActionHeading>
            )}
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel onClick={() => settle(false)}>
              {pending?.options.cancelLabel ?? "Cancel"}
            </AlertDialogCancel>
            <AlertDialogAction
              data-variant={
                pending?.options.destructive ? "destructive" : "default"
              }
              variant={pending?.options.destructive ? "destructive" : "default"}
              onClick={() => settle(true)}
            >
              {ActionIcon && (
                <ActionIcon aria-hidden="true" className="size-3.5" />
              )}
              {pending?.options.confirmLabel ?? "Confirm"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </ConfirmContext.Provider>
  )
}

export function useConfirm(): ConfirmFn {
  const context = React.useContext(ConfirmContext)
  if (context === undefined) {
    throw new Error("useConfirm must be used within a ConfirmProvider")
  }
  return context
}
