"use client"

import * as React from "react"
import { Tooltip as TooltipPrimitive } from "radix-ui"

import { cn } from "@/lib/utils"
import { composeRefs, findSafePortalContainer } from "@/components/ui/portal-container"

type TooltipPortalContextValue = {
  container: HTMLElement | undefined
  setTriggerEl: (el: HTMLElement | null) => void
}

const TooltipPortalContext =
  React.createContext<TooltipPortalContextValue | null>(null)

function TooltipProvider({
  delayDuration = 150,
  ...props
}: React.ComponentProps<typeof TooltipPrimitive.Provider>) {
  return (
    <TooltipPrimitive.Provider
      data-slot="tooltip-provider"
      delayDuration={delayDuration}
      {...props}
    />
  )
}

function Tooltip({
  ...props
}: React.ComponentProps<typeof TooltipPrimitive.Root>) {
  const [container, setContainer] = React.useState<HTMLElement | undefined>(
    undefined
  )
  const setTriggerEl = React.useCallback((el: HTMLElement | null) => {
    setContainer((prev) => {
      const next = findSafePortalContainer(el)
      return prev === next ? prev : next
    })
  }, [])
  const contextValue = React.useMemo(
    () => ({ container, setTriggerEl }),
    [container, setTriggerEl]
  )

  return (
    <TooltipPortalContext.Provider value={contextValue}>
      <TooltipProvider>
        <TooltipPrimitive.Root data-slot="tooltip" {...props} />
      </TooltipProvider>
    </TooltipPortalContext.Provider>
  )
}

function TooltipTrigger({
  ref,
  ...props
}: React.ComponentProps<typeof TooltipPrimitive.Trigger>) {
  const portal = React.useContext(TooltipPortalContext)
  const composedRef = React.useMemo(
    () => composeRefs(ref, portal?.setTriggerEl),
    [ref, portal]
  )
  return (
    <TooltipPrimitive.Trigger
      ref={composedRef}
      data-slot="tooltip-trigger"
      {...props}
    />
  )
}

function TooltipContent({
  className,
  sideOffset = 6,
  container,
  children,
  ...props
}: React.ComponentProps<typeof TooltipPrimitive.Content> & {
  container?: React.ComponentProps<typeof TooltipPrimitive.Portal>["container"]
}) {
  const portal = React.useContext(TooltipPortalContext)
  const resolvedContainer = container ?? portal?.container

  return (
    <TooltipPrimitive.Portal container={resolvedContainer}>
      <TooltipPrimitive.Content
        data-slot="tooltip-content"
        sideOffset={sideOffset}
        className={cn(
          "z-50 max-w-xs rounded-md bg-popover px-3 py-2 text-xs leading-5 text-popover-foreground shadow-md ring-1 ring-foreground/10 outline-hidden data-[side=bottom]:slide-in-from-top-2 data-[side=left]:slide-in-from-right-2 data-[side=right]:slide-in-from-left-2 data-[side=top]:slide-in-from-bottom-2 data-open:animate-in data-open:fade-in-0 data-open:zoom-in-95 data-closed:animate-out data-closed:fade-out-0 data-closed:zoom-out-95",
          className
        )}
        {...props}
      >
        {children}
      </TooltipPrimitive.Content>
    </TooltipPrimitive.Portal>
  )
}

export { Tooltip, TooltipTrigger, TooltipContent, TooltipProvider }
