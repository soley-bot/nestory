"use client"

import * as React from "react"
import { XIcon } from "lucide-react"

import { Button } from "@/components/ui/button"
import { ConfirmationDialog } from "@/components/ui/confirmation-dialog"
import {
  OverlayDismissalContext,
  discardOverlayDraftGuards,
  getOverlayDraftDecision,
  type OverlayDraftGuard,
} from "@/components/ui/overlay-dismissal-context"
import { OverlayPortalContainerProvider } from "@/components/ui/overlay-portal-container"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { cn } from "@/lib/utils"

export type ModalSize = "compact" | "default" | "wide"

const modalWidths: Record<ModalSize, string> = {
  compact: "max-w-md sm:max-w-md",
  default: "max-w-2xl sm:max-w-2xl",
  wide: "max-w-4xl sm:max-w-4xl",
}

/**
 * The action bar of a Modal. Put it as the last child of the Modal (or the last
 * child of the form inside it). It stays at the bottom of the popup while the
 * body scrolls, so the main button and the total are always on screen.
 */
export function ModalFooter({
  children,
  className,
}: {
  children: React.ReactNode
  className?: string
}) {
  return (
    <div
      className={cn(
        "sticky bottom-0 z-10 flex flex-wrap items-center justify-between gap-2 border-t bg-popover px-4 py-3 text-sm",
        className,
      )}
      data-slot="modal-footer"
    >
      {children}
    </div>
  )
}

export function Modal({
  children,
  description,
  onClose,
  open,
  size = "default",
  title,
}: {
  children: React.ReactNode
  description?: string
  onClose: () => void
  open: boolean
  /**
   * compact: short confirmations and 1-3 fields.
   * default: ordinary forms.
   * wide: lists, tables and Excel imports, so long rows and dropdowns are not squeezed.
   * The height always follows the content and stops at the screen edge; only the body scrolls.
   */
  size?: ModalSize
  title: string
}) {
  const draftGuardsRef = React.useRef(new Map<symbol, OverlayDraftGuard>())
  const closeButtonRef = React.useRef<HTMLButtonElement | null>(null)
  const previouslyFocusedElementRef = React.useRef<HTMLElement | null>(null)
  const [dismissalDecision, setDismissalDecision] = React.useState<
    "dirty" | "saving" | null
  >(null)
  const [previousOpen, setPreviousOpen] = React.useState(open)

  if (previousOpen !== open) {
    setPreviousOpen(open)
    setDismissalDecision(null)
  }

  const registerDraftGuard = React.useCallback((guard: OverlayDraftGuard) => {
    const key = Symbol("draft guard")
    draftGuardsRef.current.set(key, guard)
    return () => { draftGuardsRef.current.delete(key) }
  }, [])

  const requestClose = React.useCallback(() => {
    const decision = getOverlayDraftDecision(draftGuardsRef.current.values())
    if (decision) {
      setDismissalDecision(decision)
      return
    }

    setDismissalDecision(null)
    onClose()
  }, [onClose])

  const discardAndClose = React.useCallback((event: React.MouseEvent<HTMLButtonElement>) => {
    if (getOverlayDraftDecision(draftGuardsRef.current.values()) === "saving") {
      event.preventDefault()
      setDismissalDecision("saving")
      return
    }

    setDismissalDecision(null)
    discardOverlayDraftGuards(draftGuardsRef.current.values(), onClose)
  }, [onClose])

  const cancelDismissal = React.useCallback(() => {
    setDismissalDecision(null)
    window.setTimeout(() => closeButtonRef.current?.focus(), 0)
  }, [])

  const dismissalContext = React.useMemo(
    () => ({ portalContainer: null, registerDraftGuard, requestClose }),
    [registerDraftGuard, requestClose],
  )

  return (
    <OverlayDismissalContext.Provider value={dismissalContext}>
      <Dialog
        onOpenChange={(nextOpen) => {
          if (!nextOpen) requestClose()
        }}
        open={open}
      >
        <OverlayPortalContainerProvider value={null}>
          <DialogContent
            inert={dismissalDecision ? true : undefined}
            onCloseAutoFocus={(event) => {
              event.preventDefault()
              const previouslyFocusedElement = previouslyFocusedElementRef.current
              previouslyFocusedElementRef.current = null
              window.setTimeout(() => {
                if (previouslyFocusedElement?.isConnected) {
                  previouslyFocusedElement.focus()
                }
              }, 0)
            }}
            onOpenAutoFocus={() => {
              previouslyFocusedElementRef.current =
                document.activeElement instanceof HTMLElement
                  ? document.activeElement
                  : null
            }}
            className={cn(
              "max-h-[min(calc(100dvh-2rem),56rem)] grid-rows-[auto_minmax(0,1fr)] gap-0 overflow-hidden p-0",
              modalWidths[size],
            )}
            showCloseButton={false}
          >
            <DialogHeader className="relative gap-1 border-b p-4 pr-12 text-left">
              <DialogTitle className="min-w-0 leading-snug [overflow-wrap:anywhere]">{title}</DialogTitle>
              {description ? (
                <DialogDescription className="min-w-0 whitespace-pre-line [overflow-wrap:anywhere]">{description}</DialogDescription>
              ) : null}
              <Button
                aria-label="Close modal"
                className="absolute right-3 top-3"
                onClick={requestClose}
                ref={closeButtonRef}
                size="icon-sm"
                type="button"
                variant="ghost"
              >
                <XIcon />
              </Button>
            </DialogHeader>
            <div
              className="min-h-0 overflow-y-auto overscroll-contain"
              data-slot="modal-content"
            >
              {children}
            </div>
          </DialogContent>
        </OverlayPortalContainerProvider>
      </Dialog>
      <ConfirmationDialog
        cancelLabel={dismissalDecision === "dirty" ? "Keep editing" : "Continue waiting"}
        confirmLabel={dismissalDecision === "dirty" ? "Discard changes" : undefined}
        description={
          dismissalDecision === "dirty"
            ? "Your changes will be lost and cannot be recovered."
            : "Stay in this modal until the save finishes."
        }
        onCancel={cancelDismissal}
        onConfirm={dismissalDecision === "dirty" ? discardAndClose : undefined}
        open={open && dismissalDecision !== null}
        title={
          dismissalDecision === "dirty"
            ? "Discard unsaved changes?"
            : "Saving is still in progress"
        }
      />
    </OverlayDismissalContext.Provider>
  )
}
