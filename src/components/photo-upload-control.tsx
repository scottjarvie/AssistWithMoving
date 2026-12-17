"use client";
import { uploadRefusal } from "@/lib/upload-refusal";
import { useDraftFiles, useWebFileDraft } from "@/lib/use-web-file-draft";
import { FilePickFeedback } from "./file-pick-feedback";
import { PendingFileItem, PendingFileList } from "./pending-file-list";

import { type ChangeEvent, useCallback, useRef, useState } from "react";
import { useAction, useMutation, useQuery } from "convex/react";
import { Camera, FileImage, FileText, RotateCcw, Upload, X } from "lucide-react";

import { api } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import {
  allowedPhotoMimeTypes,
  fileSha256Hex,
  photoFileMimeType,
  imageDimensions,
  uploadFileWithProgress,
  validatePhotoUploadFile,
} from "@/lib/photo-upload";

type PhotoUploadTarget = {
  householdId: Id<"households"> | null;
  moveId: Id<"moves"> | null;
  itemId?: Id<"items">;
  boxId?: Id<"boxes">;
  room?: string;
};

type UploadedPhoto = {
  photoId: Id<"itemPhotos">;
  width?: number;
  height?: number;
  derivativeStatus?: "pending" | "ready" | "failed";
};

const uploadProgressWeights = {
  prepare: 0.15,
  original: 0.7,
  finalize: 0.15,
};

export function PhotoUploadControl({
  householdId,
  moveId,
  itemId,
  boxId,
  room,
  label = "Upload photo",
  photoType,
  privacyLevel = "normal",
  visibilityScope = "moveCollaborators",
  multiple = false,
  uploadDisabled = false,
  uploadDisabledMessage,
  onUploaded,
}: PhotoUploadTarget & {
  label?: string;
  photoType?: "item" | "boxContents" | "blueprint";
  privacyLevel?: "normal" | "private";
  visibilityScope?: "moveCollaborators" | "private";
  multiple?: boolean;
  uploadDisabled?: boolean;
  uploadDisabledMessage?: string;
  onUploaded?: (photo: UploadedPhoto) => void;
}) {
  const initUpload = useAction(api.photos.initUpload);
  const finalizeUpload = useAction(api.photos.finalizeUpload);
  const cancelUploadSession = useMutation(api.photos.cancelUploadSession);
  const imageCap = useQuery(api.photos.uploadImageCap, householdId && moveId ? { householdId, moveId } : "skip");
  const operationIds = useRef(new WeakMap<File, string>());
  const { files, currentFiles, updateFiles } = useDraftFiles<File>();
  const { check, refusalForCount, pending } = useWebFileDraft(householdId, moveId, !multiple);
  const [caption, setCaption] = useState("");
  const [progress, setProgress] = useState(0);
  const [status, setStatus] = useState<string | null>(null);
  const [fileRefusal, setFileRefusal] = useState<string | null>(null);
  const [uploadSessionId, setUploadSessionId] =
    useState<Id<"photoUploadSessions"> | null>(null);
  const [uploading, setUploading] = useState(false);
  const abortControllerRef = useRef<AbortController | null>(null);
  const uploadSessionRef = useRef<Id<"photoUploadSessions"> | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const choosePhotosButton = useRef<HTMLButtonElement>(null);
  const disabledMessage = uploadDisabled ? uploadDisabledMessage : null;
  const selectedCount = files.length;

  function clearFileInput() {
    if (fileInputRef.current) {
      fileInputRef.current.value = "";
    }
  }

  function checkSelectedFiles(files: File[]) {
    if (!files.length) return;
    setStatus(null);
    setFileRefusal(null);
    check(
      files,
      acceptSelectedFiles,
      setFileRefusal,
      () => multiple ? currentFiles.current.length : 0,
    );
  }

  function acceptSelectedFiles(nextFiles: File[]) {
    setFileRefusal(null);
    for (const selectedFile of nextFiles) {
      const validation = validatePhotoUploadFile(selectedFile, imageCap);
      if (!validation.ok) {
        setStatus(validation.message ?? "Photo is not valid.");
        return;
      }
    }

    setProgress(0);
    setStatus(null);
    setUploadSessionId(null);
    uploadSessionRef.current = null;
    updateFiles((current) => multiple ? [...current, ...nextFiles] : nextFiles);
  }

  function handleFileChange(event: ChangeEvent<HTMLInputElement>) {
    const files = Array.from(event.target.files ?? []);
    event.target.value = "";
    checkSelectedFiles(files);
  }

  async function handleUpload() {
    if (!householdId || !moveId || files.length === 0 || pending || uploading) {
      return;
    }

    for (const file of files) {
      const validation = validatePhotoUploadFile(file, imageCap);
      if (!validation.ok) {
        setStatus(validation.message ?? "Choose a valid file.");
        return;
      }
    }
    setUploading(true);
    setStatus(null);
    setFileRefusal(null);
    setProgress(0);

    const abortController = new AbortController();
    abortControllerRef.current = abortController;
    let uploadedCount = 0;
    let derivativeFailureCount = 0;

    try {
      const refusal = await refusalForCount(files.length);
      if (abortController.signal.aborted) return;
      if (refusal) {
        setFileRefusal(refusal);
        return;
      }
      for (const [index, selectedFile] of files.entries()) {
        setStatus(formatUploadStatus(index, files.length, selectedFile.name));
        const uploadedPhoto = await uploadSingleFile({
          file: selectedFile,
          abortController,
          onProgress: (fileProgress) => {
            const totalProgress = (index + fileProgress) / files.length;
            setProgress(Math.round(totalProgress * 100));
          },
        });
        uploadedCount += 1;
        if (uploadedPhoto.derivativeStatus === "failed") {
          derivativeFailureCount += 1;
        }
        onUploaded?.(uploadedPhoto);
      }

      setProgress(100);
      setStatus(formatUploadSuccess(uploadedCount, derivativeFailureCount));
      updateFiles(() => []);
      setCaption("");
      clearFileInput();
      setUploadSessionId(null);
      uploadSessionRef.current = null;
    } catch (error) {
      if (uploadedCount > 0) {
        updateFiles(() => files.slice(uploadedCount));
      }
      setStatus(photoUploadFailureMessage(error, uploadedCount));
    } finally {
      if (abortControllerRef.current === abortController) {
        abortControllerRef.current = null;
        setUploading(false);
      }
    }
  }

  async function uploadSingleFile({
    file,
    abortController,
    onProgress,
  }: {
    file: File;
    abortController: AbortController;
    onProgress: (progress: number) => void;
  }) {
    let activeUploadSessionId: Id<"photoUploadSessions"> | null = null;

    try {
      onProgress(0);
      const [dimensions, originalHash] = await Promise.all([
        imageDimensions(file),
        fileSha256Hex(file),
      ]);
      onProgress(uploadProgressWeights.prepare);

      const operationId = operationIds.current.get(file) ?? crypto.randomUUID();
      operationIds.current.set(file, operationId);
      const session = await initUpload({
        operationId,
        householdId: householdId!,
        moveId: moveId!,
        itemId,
        boxId,
        room,
        mimeType: photoFileMimeType(file),
        sizeBytes: file.size,
      });
      activeUploadSessionId =
        session.uploadSessionId as Id<"photoUploadSessions">;
      setUploadSessionId(activeUploadSessionId);
      uploadSessionRef.current = activeUploadSessionId;

      if (!session.alreadyUploaded) await uploadFileWithProgress({
        file,
        uploadUrl: session.uploadUrl,
        contentType: session.headers["Content-Type"],
        onProgress: (nextProgress) => {
          onProgress(
            uploadProgressWeights.prepare +
              (nextProgress / 100) * uploadProgressWeights.original
          );
        },
        signal: abortController.signal,
      });

      onProgress(uploadProgressWeights.prepare + uploadProgressWeights.original);

      const finalizeResult = normalizeFinalizeUploadResult(await finalizeUpload({
        householdId: householdId!,
        moveId: moveId!,
        uploadSessionId: activeUploadSessionId,
        width: dimensions?.width,
        height: dimensions?.height,
        originalHash,
        caption,
        photoType: photoType ?? (boxId ? "boxContents" : "item"),
        privacyLevel,
        visibilityScope,
        exifHandlingStatus: "pending",
        confidence: "manual",
        verificationStatus: "unreviewed",
      }));

      onProgress(1);
      setUploadSessionId(null);
      uploadSessionRef.current = null;
      return {
        photoId: finalizeResult.photoId,
        width: finalizeResult.width ?? dimensions?.width,
        height: finalizeResult.height ?? dimensions?.height,
        derivativeStatus: finalizeResult.derivativeStatus,
      };
    } catch (error) {
      if (
        householdId &&
        moveId &&
        activeUploadSessionId &&
        !(error instanceof DOMException && error.name === "AbortError")
      ) {
        await cancelUploadSession({
          householdId,
          moveId,
          uploadSessionId: activeUploadSessionId,
        });
      }
      throw error;
    }
  }

  async function handleCancel() {
    abortControllerRef.current?.abort();
    const activeUploadSessionId = uploadSessionRef.current ?? uploadSessionId;
    if (householdId && moveId && activeUploadSessionId) {
      await cancelUploadSession({
        householdId,
        moveId,
        uploadSessionId: activeUploadSessionId,
      });
    }
    uploadSessionRef.current = null;
    setUploading(false);
  }

  const canRetry =
    files.length > 0 &&
    !uploading &&
    Boolean(status) &&
    /cancelled|failed|rejected|not configured/i.test(status ?? "");

  const canSelectFiles = Boolean(
    householdId && moveId && !uploading && !uploadDisabled,
  );

  return (
    <div
      className="min-w-0 rounded-md border border-border bg-card p-2 sm:p-3"
      onDragOver={(event) => event.preventDefault()}
      onDrop={(event) => {
        event.preventDefault();
        if (canSelectFiles) {
          checkSelectedFiles(Array.from(event.dataTransfer.files));
        }
      }}
    >
      <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-3 md:grid-cols-[minmax(0,1fr)_minmax(220px,0.7fr)]">
        <div className="min-w-0 rounded-md bg-muted/40 p-2 sm:p-4">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="min-w-0">
              <div className="flex items-center gap-2 text-sm font-medium">
                <Camera className="size-4 shrink-0 text-primary" aria-hidden="true" />
                <span className="min-w-0 wrap-anywhere">{label}</span>
              </div>
              <p className="mt-1 wrap-anywhere text-xs leading-5 text-muted-foreground">
                JPEG, PNG, WebP, HEIC, HEIF, and PDF. Web versions are prepared after upload.
              </p>
            </div>
            <Button
              type="button"
              size="sm"
              variant="outline"
              className="h-auto min-h-11 max-w-full whitespace-normal"
              disabled={!canSelectFiles}
              ref={choosePhotosButton}
              onClick={() => fileInputRef.current?.click()}
            >
              <FileImage aria-hidden="true" />
              {multiple ? "Choose photos" : "Choose photo"}
            </Button>
          </div>
          <input
            hidden
            ref={fileInputRef}
            type="file"
            accept={allowedPhotoMimeTypes.join(",") + ",.heic,.heif,.pdf"}
            capture={multiple ? undefined : "environment"}
            multiple={multiple}
            aria-label={label}
            disabled={!canSelectFiles}
            onChange={handleFileChange}
          />

          <FilePickFeedback refusal={fileRefusal} checking={pending} className="mt-2" />
          <div className="mt-3 space-y-2">
            {disabledMessage ? (
              <div className="rounded-md border border-border/70 bg-background/70 px-3 py-2 text-xs text-muted-foreground">
                {disabledMessage}
              </div>
            ) : selectedCount > 0 ? (
              <div className="flex items-center gap-1 text-xs font-medium text-muted-foreground">
                <FileImage className="size-3.5 shrink-0" aria-hidden="true" />
                <span className="min-w-0 wrap-anywhere">{formatSelectedFiles(files)}</span>
              </div>
            ) : (
              <div className="rounded-md border border-border/70 bg-background/70 px-3 py-2 text-xs text-muted-foreground">
                Drop photos here or choose files.
              </div>
            )}
            <PendingFileList
              files={disabledMessage ? [] : files}
              pickerFocus={choosePhotosButton}
              className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,8rem),1fr))] gap-2"
              renderFile={(file, index) => (
                <SelectedFileTile
                  key={`${file.name}:${file.size}:${file.lastModified}:${index}`}
                  file={file}
                  index={index}
                  onRemove={() => updateFiles((current) => current.filter((_, i) => i !== index))}
                  disabled={uploading}
                />
              )}
            />
          </div>
        </div>

        <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] content-start gap-2">
          <Textarea
            rows={2}
            value={caption}
            disabled={uploading}
            onChange={(event) => setCaption(event.target.value)}
            placeholder="Caption (optional)"
            aria-label="Photo caption"
            className="min-h-16 w-full min-w-0 resize-none px-3 text-base md:text-base"
          />
          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="button"
              size="sm"
              className="h-auto min-h-11 max-w-full whitespace-normal"
              disabled={files.length === 0 || pending || uploading || uploadDisabled}
              onClick={() => void handleUpload()}
            >
              <Upload aria-hidden="true" />
              {files.length > 1 ? `Upload ${files.length}` : "Upload"}
            </Button>
            {uploading ? (
              <Button
                type="button"
                size="icon-sm"
                variant="outline"
                className="size-11"
                onClick={() => void handleCancel()}
              >
                <X aria-hidden="true" />
                <span className="sr-only">Cancel upload</span>
              </Button>
            ) : canRetry ? (
              <Button
                type="button"
                size="icon-sm"
                variant="outline"
                className="size-11"
                disabled={pending}
                onClick={() => void handleUpload()}
              >
                <RotateCcw aria-hidden="true" />
                <span className="sr-only">Retry upload</span>
              </Button>
            ) : null}
          </div>
        </div>
      </div>
      {uploading ? (
        <div className="mt-2 h-2 overflow-hidden rounded-full bg-muted">
          <div
            className="h-full bg-primary transition-[width]"
            style={{ width: `${progress}%` }}
          />
        </div>
      ) : null}
      {status ? (
        <p
          className="mt-2 text-xs text-muted-foreground"
          role="status"
          aria-live="polite"
        >
          {status}
        </p>
      ) : null}
    </div>
  );
}

function SelectedFileTile({ file, index, onRemove, disabled }: {
  file: File;
  index: number;
  onRemove: () => void;
  disabled: boolean;
}) {
  const setPreview = useCallback((element: HTMLImageElement | null) => {
    if (!element || typeof URL.createObjectURL !== "function") return;
    const url = URL.createObjectURL(file);
    element.hidden = false;
    element.src = url;
    return () => URL.revokeObjectURL(url);
  }, [file]);
  const pdf = photoFileMimeType(file) === "application/pdf";
  const Icon = pdf ? FileText : FileImage;

  return (
    <PendingFileItem
      name={file.name}
      index={index}
      onRemove={onRemove}
      disabled={disabled}
      className="overflow-hidden rounded-md border border-border bg-background"
    >
      <div className="relative grid aspect-[4/3] place-items-center bg-muted">
        <Icon className="size-6 text-muted-foreground" aria-hidden="true" />
        {pdf ? null : (
          // eslint-disable-next-line @next/next/no-img-element
          <img ref={setPreview} alt="" draggable={false} loading="lazy" decoding="async" className="absolute inset-0 size-full object-cover" onError={(event) => { event.currentTarget.hidden = true; }} />
        )}
      </div>
      <p className="truncate px-2 py-1.5 text-xs text-muted-foreground" title={file.name}>
        {file.name} · {formatFileSize(file.size)}
      </p>
    </PendingFileItem>
  );
}

function formatSelectedFiles(files: File[]) {
  if (files.length === 1) {
    return files[0]?.name ?? "1 photo selected";
  }
  return `${files.length} photos selected`;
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

function formatUploadStatus(index: number, total: number, fileName: string) {
  if (total === 1) {
    return `Uploading ${fileName}.`;
  }
  return `Uploading ${index + 1} of ${total}: ${fileName}.`;
}

function formatUploadSuccess(count: number, derivativeFailureCount: number) {
  if (derivativeFailureCount > 0) {
    return count === 1
      ? "Photo uploaded. Web versions need retry."
      : `${count} photos uploaded. ${derivativeFailureCount} need web-version retry.`;
  }

  return count === 1
    ? "Photo uploaded. Web versions ready."
    : `${count} photos uploaded. Web versions ready.`;
}

export function photoUploadFailureMessage(error: unknown, uploadedCount = 0) {
  const prefix =
    uploadedCount > 0
      ? `${uploadedCount} ${uploadedCount === 1 ? "photo" : "photos"} uploaded. `
      : "";

  const refusal = uploadRefusal(error);
  if (refusal) return `${prefix}${refusal.message}`;
  if (error instanceof DOMException && error.name === "AbortError") {
    return `${prefix}Upload cancelled.`;
  }

  const message = error instanceof Error ? error.message : "";
  if (
    /Backblaze B2 is not configured|NoSuchBucket|bad_auth_token|SignatureDoesNotMatch/i.test(
      message
    )
  ) {
    return `${prefix}Photo storage is not configured. Retry after setup is fixed.`;
  }

  if (
    /CORS|Failed to fetch|NetworkError|Upload failed|status 403|status 404/i.test(
      message
    )
  ) {
    return `${prefix}Photo storage rejected the upload. Check bucket CORS, credentials, and retry.`;
  }

  return `${prefix}Upload failed. Retry when ready.`;
}

function normalizeFinalizeUploadResult(value: unknown): {
  photoId: Id<"itemPhotos">;
  derivativeStatus?: "pending" | "ready" | "failed";
  width?: number;
  height?: number;
} {
  if (typeof value === "string") {
    return { photoId: value as Id<"itemPhotos"> };
  }
  if (value && typeof value === "object") {
    const result = value as {
      photoId?: string;
      derivativeStatus?: "pending" | "ready" | "failed";
      width?: number;
      height?: number;
    };
    if (result.photoId) {
      return {
        photoId: result.photoId as Id<"itemPhotos">,
        derivativeStatus: result.derivativeStatus,
        width: result.width,
        height: result.height,
      };
    }
  }
  throw new Error("Upload finalization did not return a photo id.");
}
