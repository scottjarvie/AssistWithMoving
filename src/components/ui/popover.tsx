"use client"

import * as React from "react"
import { Popover as PopoverPrimitive } from "radix-ui"

import { cn } from "@/lib/utils"
import { composeRefs, findSafePortalContainer } from "@/components/ui/portal-container"

type PopoverPortalContextValue = {
  container: HTMLElement | undefined
  setTriggerEl: (el: HTMLElement | null) => void
}

const PopoverPortalContext =
  React.createContext<PopoverPortalContextValue | null>(null)

function Popover({
  ...props
}: React.ComponentProps<typeof PopoverPrimitive.Root>) {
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
    <PopoverPortalContext.Provider value={contextValue}>
      <PopoverPrimitive.Root data-slot="popover" {...props} />
    </PopoverPortalContext.Provider>
  )
}

function PopoverTrigger({
  ref,
  ...props
}: React.ComponentProps<typeof PopoverPrimitive.Trigger>) {
  const portal = React.useContext(PopoverPortalContext)
  const composedRef = React.useMemo(
    () => composeRefs(ref, portal?.setTriggerEl),
    [ref, portal]
  )
  return (
    <PopoverPrimitive.Trigger
      ref={composedRef}
      data-slot="popover-trigger"
      {...props}
    />
  )
}

function PopoverAnchor({
  ref,
  ...props
}: React.ComponentProps<typeof PopoverPrimitive.Anchor>) {
  const portal = React.useContext(PopoverPortalContext)
  const composedRef = React.useMemo(
    () => composeRefs(ref, portal?.setTriggerEl),
    [ref, portal]
  )
  return (
    <PopoverPrimitive.Anchor
      ref={composedRef}
      data-slot="popover-anchor"
      {...props}
    />
  )
}

function PopoverContent({
  className,
  align = "center",
  sideOffset = 4,
  container,
  ...props
}: React.ComponentProps<typeof PopoverPrimitive.Content> & {
  container?: React.ComponentProps<typeof PopoverPrimitive.Portal>["container"]
}) {
  const portal = React.useContext(PopoverPortalContext)
  const resolvedContainer = container ?? portal?.container

  return (
    <PopoverPrimitive.Portal container={resolvedContainer}>
      <PopoverPrimitive.Content
        data-slot="popover-content"
        align={align}
        sideOffset={sideOffset}
        className={cn(
          "z-50 w-72 origin-(--radix-popover-content-transform-origin) rounded-lg bg-popover p-3 text-popover-foreground shadow-md ring-1 ring-foreground/10 outline-hidden duration-100 data-[side=bottom]:slide-in-from-top-2 data-[side=left]:slide-in-from-right-2 data-[side=right]:slide-in-from-left-2 data-[side=top]:slide-in-from-bottom-2 data-open:animate-in data-open:fade-in-0 data-open:zoom-in-95 data-closed:animate-out data-closed:fade-out-0 data-closed:zoom-out-95",
          className
        )}
        {...props}
      />
    </PopoverPrimitive.Portal>
  )
}

export { Popover, PopoverTrigger, PopoverContent, PopoverAnchor }
