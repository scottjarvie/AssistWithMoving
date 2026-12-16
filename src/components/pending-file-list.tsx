"use client";

import { useId, useState, type ReactNode } from "react";

import { Button } from "@/components/ui/button";

const previewCount = 20;

export function PendingFileList<T>({
  files,
  className,
  renderFile,
}: {
  files: T[];
  className: string;
  renderFile: (file: T, index: number) => ReactNode;
}) {
  const listId = useId();
  const [expanded, setExpanded] = useState(false);
  return (
    <div className="space-y-2">
      <ul
        id={listId}
        aria-label="Pending attachments"
        tabIndex={files.length > 4 ? 0 : undefined}
        className={`max-h-64 overflow-y-auto ${className}`}
      >
        {(expanded ? files : files.slice(0, previewCount)).map(renderFile)}
      </ul>
      {files.length > previewCount && (
        <Button
          type="button"
          variant="outline"
          className="min-h-11"
          aria-controls={listId}
          aria-expanded={expanded}
          onClick={() => setExpanded(!expanded)}
        >
          {expanded ? "Collapse" : `Show all ${files.length}`}
        </Button>
      )}
    </div>
  );
}
