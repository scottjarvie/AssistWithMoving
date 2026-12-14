"use client";

import { useEffect, useRef, useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import { ClipboardList, Inbox, PackageCheck, Plus, X } from "lucide-react";

import { ShellQuickCapture } from "./shell-quick-capture";
import { CaptureMoveSwitcher } from "@/components/capture-move-switcher";
import { IngestionCaptureForm } from "@/components/ingestion-capture-form";
import { useMoveWorkspace } from "@/components/move-workspace-context";
import { Button } from "@/components/ui/button";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";

// Shared Add menu for the desktop sidebar and mobile bottom bar.
export function MobileCaptureAction({
  variant = "mobile",
}: {
  variant?: "mobile" | "sidebar";
}) {
  function openMenu() {
    const menu = document.getElementById("workspace-add");
    if (menu instanceof HTMLDialogElement) menu.showModal();
  }
  return (
    <>
      {variant === "sidebar" ? (
        <button
          type="button"
          aria-label="Add"
          aria-haspopup="dialog"
          onClick={openMenu}
          className="flex min-h-11 w-full items-center gap-3 rounded-md bg-primary px-3 text-sm font-medium text-primary-foreground transition-colors hover:bg-primary/90"
        >
          <Plus className="size-4" strokeWidth={2.75} aria-hidden="true" />
          Add
        </button>
      ) : (
        <button
          type="button"
          aria-label="Add"
          aria-haspopup="dialog"
          onClick={openMenu}
          className="flex h-14 w-14 shrink-0 flex-col items-center justify-center gap-0.5 bg-primary text-[10px] font-semibold text-primary-foreground"
        >
          <Plus className="size-7" strokeWidth={2.75} aria-hidden="true" />
          Add
        </button>
      )}
    </>
  );
}

// Keep Quick Capture mounted across closes and viewport changes so a draft
// survives returning to the list. Native dialogs stack with the kit's dialogs.
export function WorkspaceAddMenu() {
  const router = useRouter();
  const dialog = useRef<HTMLDialogElement>(null);
  const pathname = usePathname();
  useEffect(() => {
    dialog.current?.close();
  }, [pathname]);
  const [captureOpen, setCaptureOpen] = useState(false);
  const { householdId, moveId } = useMoveWorkspace();
  const hasActiveMove = Boolean(householdId && moveId);

  function openCapture() {
    dialog.current?.close();
    if (!hasActiveMove) {
      router.push("/app/moves");
      return;
    }
    setCaptureOpen(true);
  }

  function goToMovableUnits() {
    dialog.current?.close();
    // Land on Movable Units with the "add a movable unit" dialog already open
    // (the page opens it on the #add-unit hash), instead of dropping the user on
    // the list with no way to create one.
    router.push(moveId ? "/app/movable-units#add-unit" : "/app/moves");
  }

  function goToItems() {
    dialog.current?.close();
    // Land on the Items page with the manual Add form already open (the page's
    // task tab is hash-driven), instead of dropping the user on the browse list
    // with nothing in an add state.
    router.push(moveId ? "/app/items#add-inventory" : "/app/moves");
  }

  return (
    <>
      <dialog
        id="workspace-add"
        ref={dialog}
        aria-labelledby="workspace-add-title"
        className="fixed inset-x-0 bottom-0 top-auto mx-auto max-h-[90dvh] w-full max-w-md overflow-y-auto rounded-t-xl bg-popover p-4 pb-[calc(env(safe-area-inset-bottom)+1rem)] text-popover-foreground backdrop:bg-scrim"
        onClick={(event) => {
          if (event.target !== event.currentTarget) return;
          const bounds = event.currentTarget.getBoundingClientRect();
          if (
            event.clientY < bounds.top ||
            event.clientY > bounds.bottom ||
            event.clientX < bounds.left ||
            event.clientX > bounds.right
          ) {
            event.currentTarget.close();
          }
        }}
      >
        <div className="mb-2 flex items-center justify-between">
          <h2 id="workspace-add-title" className="font-semibold">
            Add to your move
          </h2>
          <Button
            type="button"
            size="icon-touch"
            variant="ghost"
            aria-label="Close"
            onClick={() => dialog.current?.close()}
          >
            <X />
          </Button>
        </div>
        <div className="grid gap-2">
          <Button
            type="button"
            variant="outline"
            size="touch"
            onClick={openCapture}
          >
            <Inbox aria-hidden="true" />
            Capture photos &amp; notes
          </Button>
          <Button
            type="button"
            size="touch"
            variant="outline"
            onClick={goToMovableUnits}
          >
            <PackageCheck aria-hidden="true" />
            Add a box or tote
          </Button>
          <Button
            type="button"
            size="touch"
            variant="outline"
            onClick={goToItems}
          >
            <ClipboardList aria-hidden="true" />
            Add an item
          </Button>
          <ShellQuickCapture onPickMove={() => dialog.current?.close()} />
        </div>
      </dialog>

      <Sheet open={captureOpen} onOpenChange={setCaptureOpen}>
        <SheetContent
          side="bottom"
          className="max-h-[85vh] overflow-y-auto pb-[calc(env(safe-area-inset-bottom)+1rem)]"
        >
          <SheetHeader>
            <SheetTitle>Capture photos &amp; notes</SheetTitle>
            <SheetDescription>
              Photos, voice notes, and directions for your connected agent.
            </SheetDescription>
          </SheetHeader>
          <div className="space-y-3 px-4 pb-4">
            {hasActiveMove ? (
              <>
                <CaptureMoveSwitcher />
                <IngestionCaptureForm
                  householdId={householdId}
                  moveId={moveId}
                />
              </>
            ) : (
              <p className="py-3 text-sm text-muted-foreground">
                Select or create a move first.
              </p>
            )}
          </div>
        </SheetContent>
      </Sheet>
    </>
  );
}
