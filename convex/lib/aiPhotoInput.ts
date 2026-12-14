import { v } from "convex/values";
import { uploadTargetValidator } from "./aiUploadSession";

export const chatFilesMetadata = { "openai/fileParams": ["file", "files"] };
export const chatFileValidator = v.object({
  file_id: v.string(),
  download_url: v.string(),
  file_name: v.optional(v.string()),
  mime_type: v.optional(v.string()),
  sha256: v.optional(v.string()),
});

export const photoPullInputFields = {
  mode: v.optional(v.union(v.literal("chat_attachment"), v.literal("fetch_url"))),
  file: v.optional(chatFileValidator),
  files: v.optional(v.array(chatFileValidator)),
  url: v.optional(v.string()),
  sha256: v.optional(v.string()),
  mimeType: v.optional(v.string()),
  caption: v.optional(v.string()),
  attachTo: v.optional(uploadTargetValidator),
};
