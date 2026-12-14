import * as React from "react"
import { CircleAlertIcon, CircleHelpIcon, type LucideIcon } from "lucide-react"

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
import { ActionHeading, focusScrollableDetails } from "./action-heading"

export interface ConfirmOptions {
  icon?: LucideIcon
  title: string
  description?: string
  confirmLabel?: string
  cancelLabel?: string
  destructive?: boolean
}

type ConfirmFn = (options: ConfirmOptions) => Promise<boolean>

const ConfirmContext = React.createContext<ConfirmFn | undefined>(undefined)

interface PendingConfirm {
  options: ConfirmOptions
  resolve: (value: boolean) => void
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
        prev?.resolve(false)
        return { options, resolve }
      })
    })
  }, [])

  const settle = React.useCallback((value: boolean) => {
    setPending((prev) => {
      prev?.resolve(value)
      return null
    })
  }, [])

  return (
    <ConfirmContext.Provider value={confirm}>
      {children}
      <AlertDialog
        open={pending !== null}
        onOpenChange={(open) => {
          if (!open) settle(false)
        }}
      >
        <AlertDialogContent
          data-action-dialog={
            pending?.options.destructive ? "danger" : "neutral"
          }
        >
          <AlertDialogHeader ref={focusScrollableDetails} data-action-body="">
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
                className={pending?.options.description ? undefined : "sr-only"}
              >
                {pending?.options.description}
              </AlertDialogDescription>
            </ActionHeading>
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
