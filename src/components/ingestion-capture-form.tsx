"use client";

import { CaptureBar } from "./capture-bar";
import { FilePickFeedback } from "./file-pick-feedback";
import { PendingFileItem, PendingFileList } from "./pending-file-list";
import { useDraftFiles, useWebFileDraft } from "@/lib/use-web-file-draft";
import { type ChangeEvent, useRef, useState } from "react";
import { useMutation } from "convex/react";
import { ConvexError } from "convex/values";
import {
  Camera,
  FileAudio,
  FileImage,
  FileVideo,
  Info,
  Loader2,
  Plus,
} from "lucide-react";

import { api } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Textarea } from "@/components/ui/textarea";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import {
  mediaKindForMimeType,
  photoFileMimeType,
  validateMediaUploadFile,
} from "@/lib/photo-upload";
import { useMediaUpload } from "@/components/media-upload-provider";

type PendingAttachment = {
  file: File;
  kind: "image" | "audio" | "video";
};

// Whether a batch of media becomes one entry per image (the agent treats each
// photo as its own item) or a single combined entry holding the whole batch.
type CaptureScope = "perImage" | "combined";

// Mobile-first capture: photos/voice notes/clips plus typed (or dictated)
// directions become ingestion-queue entries for the user's AI agent. With
// multiple images the user defaults to ONE combined entry and can opt IN to
// splitting into one entry per photo. Submitting saves the entry immediately and
// uploads the photos in the BACKGROUND, so the form is free for the next capture
// right away (see media-upload-provider).
export function IngestionCaptureForm({
  householdId,
  moveId,
  moveTitle,
  onCreated,
  targetBoxCode,
  boxContextInstructions,
}: {
  householdId: Id<"households"> | null;
  moveId: Id<"moves"> | null;
  moveTitle?: string;
  // Fired after at least one queue entry is successfully created — lets a host
  // surface (e.g. the capture Sheet) refresh a count or close.
  onCreated?: (created: { entryCount: number }) => void;
  // When the capture is launched from a specific movable unit, the unit code is
  // shown as a target badge and boxContextInstructions is merged into every
  // queued entry so the agent packs the results into that existing box.
  targetBoxCode?: string;
  boxContextInstructions?: string;
}) {
  const createEntry = useMutation(api.ingestionQueue.createEntry);
  const { enqueue } = useMediaUpload();

  const { files: attachments, currentFiles, updateFiles } = useDraftFiles<PendingAttachment>();
  const { check, refusalForCount, pending } = useWebFileDraft(householdId, moveId);
  const [includeFiles, setIncludeFiles] = useState(false);
  const [context, setContext] = useState("");
  const [instructions, setInstructions] = useState("");
  // Optional: pre-declare what this capture is (item vs box/tote) so the
  // processing agent doesn't have to guess (agent gap #4). "" = let the agent
  // decide.
  const [itemKind, setItemKind] = useState<"" | "loose_item" | "box" | "tote">(
    "",
  );
  // Default to one combined entry; the user opts IN to splitting per photo.
  const [scope, setScope] = useState<CaptureScope>("combined");
  const [saving, setSaving] = useState(false);
  const [status, setStatus] = useState<string | null>(null);
  const [fileRefusal, setFileRefusal] = useState<string | null>(null);
  const pickerFocus = useRef<{ focus: () => void } | null>(null);
  const chooseFilesButton = useRef<HTMLButtonElement>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const cameraInputRef = useRef<HTMLInputElement | null>(null);
  const canAttachMedia = Boolean(householdId && moveId && !saving);
  const canSubmit =
    canAttachMedia && !pending &&
    (instructions.trim().length > 0 || attachments.length > 0);

  // PDFs use the image transport but are documents, never separate inventory photos.
  const isPhoto = (attachment: PendingAttachment) =>
    attachment.kind === "image" &&
    photoFileMimeType(attachment.file) !== "application/pdf";
  const imageCount = attachments.filter(isPhoto).length;
  // The per-image scope only changes behavior when there are 2+ images to split.
  const scopeChoiceVisible = imageCount > 1;
  const perImage = scopeChoiceVisible && scope === "perImage";

  function handleFilesChange(event: ChangeEvent<HTMLInputElement>) {
    const files = Array.from(event.target.files ?? []);
    event.target.value = "";
    attach(files);
  }

  function attach(files: File[]) {
    if (!files.length || !canAttachMedia) return;
    setStatus(null);
    setFileRefusal(null);
    check(files, accept, setFileRefusal, () => currentFiles.current.length);
  }

  function accept(files: File[]) {
    setStatus(null);
    setFileRefusal(null);
    const accepted: PendingAttachment[] = [];
    for (const file of files) {
      const validation = validateMediaUploadFile(
        file,
        moveTitle ? undefined : Number.MAX_SAFE_INTEGER,
      );
      const kind = mediaKindForMimeType(photoFileMimeType(file));
      if (!validation.ok || !kind) {
        setStatus(
          validation.message ?? `${file.name} is not a supported file.`,
        );
        continue;
      }
      accepted.push({ file, kind });
    }
    if (accepted.length) setIncludeFiles(false);
    updateFiles((current) => [...current, ...accepted]);
  }

  async function handleAddToQueue() {
    if (!householdId || !moveId || saving || pending) {
      return;
    }
    if (!instructions.trim() && attachments.length === 0) {
      setStatus("Add a note, a photo, or a voice file first.");
      return;
    }

    setSaving(true);
    setStatus(null);
    setFileRefusal(null);

    try {
      // Check the whole draft before the first entry, including when splitting photos.
      if (attachments.length > 0) {
        const refusal = await refusalForCount(attachments.length);
        if (refusal) {
          setFileRefusal(refusal);
          return;
        }
      }
      const trimmedInstructions =
        [context, instructions.trim()].filter(Boolean).join("\n") || undefined;
      // When launched from a movable unit, fold the box handoff context into
      // every entry so the agent packs results into that existing box.
      const effectiveInstructions = boxContextInstructions
        ? [boxContextInstructions, trimmedInstructions]
            .filter(Boolean)
            .join("\n\n")
        : trimmedInstructions;

      // Split images out so the per-image fan-out only covers photos; audio/video
      // always ride along on a single entry (index 0 in the split path).
      const imageAttachments = attachments.filter(isPhoto);
      const nonImageAttachments = attachments.filter(
        (attachment) => !isPhoto(attachment),
      );

      let entryCount = 0;
      if (perImage) {
        // One queued entry per image. createEntry runs FIRST (empty media,
        // expectedMediaCount = how many files we will upload for it); the
        // background uploader then attaches each photo as it finishes. Non-image
        // media folds into the first entry so nothing is dropped.
        for (const [index, attachment] of imageAttachments.entries()) {
          const extras = index === 0 ? nonImageAttachments : [];
          const entryId = await createEntry({
            householdId,
            moveId,
            instructions: effectiveInstructions,
            itemKind: itemKind || undefined,
            scopeHint: "singleItem",
            mediaPhotoIds: [],
            expectedMediaCount: 1 + extras.length,
          });
          enqueue(
            { entryId, householdId, moveId },
            [attachment, ...extras].map((item) => ({
              file: item.file,
              kind: item.kind,
            })),
          );
          entryCount += 1;
        }
      } else {
        // One combined entry holding all media. createEntry first (empty media,
        // expectedMediaCount = total attachments), then every file uploads in
        // the background and attaches to that entry.
        const entryId = await createEntry({
          householdId,
          moveId,
          instructions: effectiveInstructions,
          itemKind: itemKind || undefined,
          scopeHint:
            scopeChoiceVisible && scope === "combined" ? "scene" : undefined,
          mediaPhotoIds: [],
          expectedMediaCount: attachments.length,
        });
        if (attachments.length > 0) {
          enqueue(
            { entryId, householdId, moveId },
            attachments.map((attachment) => ({
              file: attachment.file,
              kind: attachment.kind,
            })),
          );
        }
        entryCount = 1;
      }

      // Free the form immediately — uploads continue in the background.
      updateFiles(() => []);
      setInstructions("");
      setItemKind("");
      setScope("combined");
      // Room hint intentionally kept: capture sessions usually walk one room.
      const hadMedia = attachments.length > 0;
      setStatus(
        moveTitle && hadMedia
          ? "Added to the queue. Files are uploading in the background."
          : hadMedia
            ? entryCount > 1
              ? `Added ${entryCount} captures — photos uploading in the background. Ready for the next.`
              : "Added to the queue — photos uploading in the background. Ready for the next capture."
            : "Added to the queue. Ready for the next capture.",
      );
      onCreated?.({ entryCount });
    } catch (error) {
      // createEntry failed — keep the form intact so the user can retry.
      if (error instanceof ConvexError && typeof error.data === "string") {
        setFileRefusal(error.data);
      } else {
        setStatus("Could not save this capture. Check your connection and retry.");
      }
    } finally {
      setSaving(false);
    }
  }

  const media = (
    <>
      <PendingFileList
        files={attachments}
        pickerFocus={moveTitle ? pickerFocus : chooseFilesButton}
        className="grid grid-cols-1 gap-2 sm:grid-cols-2"
        renderFile={(attachment, index) => (
          <PendingFileItem
            key={`${attachment.file.name}-${index}`}
            name={attachment.file.name}
            index={index}
            disabled={saving}
            onRemove={() => updateFiles((current) => current.filter((_, i) => i !== index))}
            className="flex min-h-14 items-center gap-2 rounded-md border border-border bg-background py-1.5 pr-12 pl-2 text-xs"
          >
            <span className="flex min-w-0 items-center gap-2">
              {attachmentIcon(attachment.kind)}
              <span className="min-w-0">
                <span className="block truncate font-medium">
                  {attachment.file.name}
                </span>
                <span className="text-muted-foreground">
                  {formatFileSize(attachment.file.size)}
                </span>
              </span>
            </span>
            <Badge variant="outline" className="ml-auto max-[240px]:hidden">
              {photoFileMimeType(attachment.file) === "application/pdf"
                ? "PDF"
                : attachment.kind}
            </Badge>
          </PendingFileItem>
        )}
      />
      {scopeChoiceVisible ? (
        <div className="rounded-md bg-muted/40 p-2 sm:p-3">
          <p className="text-xs font-medium text-foreground">
            How should your AI treat these {imageCount} photos?
          </p>
          <div
            role="group"
            aria-label="Capture scope"
            className="mt-2 grid grid-cols-1 gap-2 sm:grid-cols-2"
          >
            <Button
              type="button"
              variant={scope === "combined" ? "default" : "outline"}
              className="h-auto min-h-11 max-w-full whitespace-normal"
              aria-pressed={scope === "combined"}
              disabled={saving}
              onClick={() => setScope("combined")}
            >
              One entry
            </Button>
            <Button
              type="button"
              variant={scope === "perImage" ? "default" : "outline"}
              className="h-auto min-h-11 max-w-full whitespace-normal"
              aria-pressed={scope === "perImage"}
              disabled={saving}
              onClick={() => setScope("perImage")}
            >
              Separate entries
            </Button>
          </div>
          <p className="mt-2 text-xs leading-5 text-muted-foreground">
            {scope === "perImage"
              ? "Each photo becomes its own queued capture (one entry per photo) — best when every photo is a separate item."
              : "All photos stay in a single capture — best for one scene, room, or box shot from several angles."}
          </p>
        </div>
      ) : null}
    </>
  );
  const options = (
    <div className="space-y-1.5">
      <label
        htmlFor="capture-item-kind"
        className="text-sm font-medium text-foreground"
      >
        Kind <span className="text-muted-foreground">(optional)</span>
      </label>
      <select
        id="capture-item-kind"
        value={itemKind}
        onChange={(event) =>
          setItemKind(event.target.value as "" | "loose_item" | "box" | "tote")
        }
        aria-label="What kind of unit is this capture"
        disabled={!householdId || !moveId || saving}
        className="min-h-11 w-full rounded-md border border-input bg-background px-3 text-base disabled:cursor-not-allowed disabled:opacity-50 sm:w-56"
      >
        <option value="">Let your AI decide</option>
        <option value="loose_item">Loose item</option>
        <option value="box">Box</option>
        <option value="tote">Tote</option>
      </select>
      <p className="text-xs text-muted-foreground">
        Pre-declare item vs box/tote so your AI doesn&apos;t have to guess.
      </p>
    </div>
  );
  if (moveTitle && householdId && moveId) {
    return (
      <CaptureBar
        target={{ householdId, moveId, moveTitle }}
        text={instructions}
        setText={setInstructions}
        context={context}
        select={setContext}
        attach={attach}
        locked={!canAttachMedia}
        ready={canSubmit && (!attachments.length || includeFiles)}
        send={handleAddToQueue}
        media={
          <>
            {media}
            {attachments.length > 0 && (
              <label className="flex min-h-11 items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  checked={includeFiles}
                  onChange={(event) => setIncludeFiles(event.target.checked)}
                />
                Include these files in the capture queue
              </label>
            )}
          </>
        }
        options={options}
        clearOptions={() => setItemKind("")}
        status={status}
        checkingFiles={pending}
        fileRefusal={fileRefusal}
        focusPickerRef={pickerFocus}
        hasFiles={attachments.length > 0}
      />
    );
  }

  return (
    <Card size="sm">
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          Add to Queue
          <Popover>
            <PopoverTrigger asChild>
              <button
                type="button"
                aria-label="How the queue works"
                className="-my-3 grid size-11 place-items-center text-muted-foreground transition-colors hover:text-foreground"
              >
                <Info className="size-4" aria-hidden="true" />
              </button>
            </PopoverTrigger>
            <PopoverContent className="w-64 text-xs leading-5">
              Drop photos, voice notes, and directions here. Your connected AI
              agent processes them later — nothing becomes inventory until you
              approve it.
            </PopoverContent>
          </Popover>
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-3">
        {targetBoxCode ? (
          <Badge variant="secondary" className="w-fit gap-1.5">
            Adding to {targetBoxCode}
          </Badge>
        ) : null}
        <div className="rounded-md bg-muted/40 p-2 sm:p-3">
          <div className="flex flex-wrap items-center gap-2">
            <span className="flex items-center gap-1.5 text-sm font-medium text-foreground">
              Media
              <Popover>
                <PopoverTrigger asChild>
                  <button
                    type="button"
                    aria-label="About adding media"
                    className="-my-3 grid size-11 place-items-center text-muted-foreground transition-colors hover:text-foreground"
                  >
                    <Info className="size-4" aria-hidden="true" />
                  </button>
                </PopoverTrigger>
                <PopoverContent className="w-64 text-xs leading-5">
                  Attach photos, voice notes, or short clips. They ride along
                  with your directions for the agent to process.
                </PopoverContent>
              </Popover>
            </span>
            <span className="ml-auto flex min-w-0 max-w-full flex-wrap gap-2">
              <Button
                type="button"
                size="sm"
                variant="outline"
                className="h-auto min-h-11 max-w-full whitespace-normal"
                disabled={!canAttachMedia}
                ref={chooseFilesButton}
                onClick={() => fileInputRef.current?.click()}
              >
                <FileImage aria-hidden="true" />
                Choose files
              </Button>
              <Button
                type="button"
                size="sm"
                variant="outline"
                className="h-auto min-h-11 max-w-full whitespace-normal"
                disabled={!canAttachMedia}
                onClick={() => cameraInputRef.current?.click()}
              >
                <Camera aria-hidden="true" />
                Camera
              </Button>
            </span>
          </div>
          <input
            hidden
            ref={fileInputRef}
            type="file"
            accept="image/*,audio/*,video/*,application/pdf,.heic,.heif,.pdf"
            multiple
            aria-label="Choose media files"
            disabled={!canAttachMedia}
            onChange={handleFilesChange}
          />
          <input
            hidden
            ref={cameraInputRef}
            type="file"
            accept="image/*"
            capture="environment"
            aria-label="Take a photo"
            disabled={!canAttachMedia}
            onChange={handleFilesChange}
          />
          <FilePickFeedback refusal={fileRefusal} checking={pending} className="mt-2" />
        </div>

        {media}
        <div className="space-y-1.5">
          <label
            htmlFor="capture-directions"
            className="text-sm font-medium text-foreground"
          >
            Directions/Requests
          </label>
          <Textarea
            id="capture-directions"
            value={instructions}
            onChange={(event) => setInstructions(event.target.value)}
            aria-label="Directions/Requests"
            rows={2}
            className="min-h-32 w-full min-w-0 resize-none px-3 py-2 text-base md:text-base"
            autoCapitalize="sentences"
            autoCorrect="on"
            disabled={!householdId || !moveId || saving}
          />
        </div>

        {options}
        <div className="flex flex-wrap items-center gap-2">
          <Button
            type="button"
            className="h-auto min-h-11 w-full whitespace-normal sm:w-auto"
            disabled={!canSubmit}
            onClick={() => void handleAddToQueue()}
          >
            {saving ? (
              <Loader2 className="animate-spin" aria-hidden="true" />
            ) : (
              <Plus aria-hidden="true" />
            )}
            {perImage
              ? `Add ${imageCount} entries to queue`
              : attachments.length
                ? `Add ${attachments.length} ${attachments.length === 1 ? "file" : "files"} to queue`
                : "Add note to queue"}
          </Button>
          {!canSubmit && moveId ? (
            <span className="text-xs text-muted-foreground">
              Add a note or media first.
            </span>
          ) : null}
        </div>

        {status ? (
          <p
            className="text-xs text-muted-foreground"
            role="status"
            aria-live="polite"
          >
            {status}
          </p>
        ) : null}
      </CardContent>
    </Card>
  );
}

function attachmentIcon(kind: PendingAttachment["kind"]) {
  if (kind === "audio") {
    return (
      <FileAudio className="size-4 shrink-0 text-primary" aria-hidden="true" />
    );
  }
  if (kind === "video") {
    return (
      <FileVideo className="size-4 shrink-0 text-primary" aria-hidden="true" />
    );
  }
  return (
    <FileImage className="size-4 shrink-0 text-primary" aria-hidden="true" />
  );
}

function formatFileSize(value: number) {
  if (value < 1024) {
    return `${value} B`;
  }
  if (value < 1024 * 1024) {
    return `${Math.round(value / 1024)} KB`;
  }
  return `${(value / (1024 * 1024)).toFixed(1)} MB`;
}
