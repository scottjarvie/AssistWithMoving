"use client";

import { useEffect, useRef, useState } from "react";
import { useConvex } from "convex/react";

import { api } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";

export function useWebFileDraft(
  householdId: Id<"households"> | null,
  moveId: Id<"moves"> | null,
  singlePhoto = false,
) {
  const convex = useConvex();
  const queue = useRef(Promise.resolve());
  const scope = useRef(0);
  const [pendingCount, setPendingCount] = useState(0);

  useEffect(() => {
    return () => { scope.current += 1; };
  }, [householdId, moveId, singlePhoto]);

  async function refusalForCount(fileCount: number) {
    if (!householdId || !moveId) return "Choose a move before adding files.";
    try {
      return await convex.query(api.photos.checkWebFileDraft, {
        householdId,
        moveId,
        fileCount,
        singlePhoto,
      });
    } catch {
      return "Could not check the file limit. Try again.";
    }
  }

  function check(
    files: File[],
    accept: (files: File[]) => void,
    report: (message: string) => void,
    stagedCount = () => 0,
  ) {
    if (!householdId || !moveId || files.length === 0) return;
    const currentScope = scope.current;
    setPendingCount((count) => count + 1);
    // Commit results in picker order, even when several selections arrive quickly.
    queue.current = queue.current.then(async () => {
      try {
        if (scope.current !== currentScope) return;
        const refusal = await refusalForCount(stagedCount() + files.length);
        if (scope.current !== currentScope) return;
        if (refusal) report(refusal);
        else accept(files);
      } catch {
        if (scope.current === currentScope) report("Could not add these files. Try again.");
      } finally {
        setPendingCount((count) => count - 1);
      }
    });
  }

  return { check, refusalForCount, pending: pendingCount > 0 };
}

export function useDraftFiles<T>() {
  const [files, setFiles] = useState<T[]>([]);
  // An approval can be followed by the next queued check before React renders.
  const currentFiles = useRef(files);
  function updateFiles(update: (current: T[]) => T[]) {
    currentFiles.current = update(currentFiles.current);
    setFiles(currentFiles.current);
  }
  return { files, currentFiles, updateFiles };
}
