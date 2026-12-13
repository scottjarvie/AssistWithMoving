import type { MovingIconId } from "@/components/icons/MovingIcon";
import type { LadderPrompt } from "@/components/tasteKit/TasteKit";

/**
 * Moving's prompt ladder (Law 30): short, copyable and self-explaining, from a
 * quick look-up (1) to real planning work (3). Home shows the first set; the
 * Ideas tab shows all of them.
 */
export type MovingPrompt = Pick<LadderPrompt, "level" | "prompt"> & {
  /** What you would be doing, in two or three words; the row's bold title. */
  title: string;
  /** The record the prompt is about, drawn at the start of the row. */
  icon: MovingIconId;
};

export const movingPrompts: MovingPrompt[] = [
  { level: 1, title: "Finding one thing", icon: "moving-box", prompt: "Which box has the coffee grinder and kettle?" },
  { level: 1, title: "Finishing the kitchen", icon: "moving-room", prompt: "What is still unboxed for the kitchen?" },
  {
    level: 2,
    title: "Comparing mover quotes",
    icon: "moving-inventory",
    prompt:
      "Compare our three mover quotes line by line. Who charges extra for stairs or packing?",
  },
  {
    level: 2,
    title: "Getting ready for move day",
    icon: "moving-checklist",
    prompt:
      "Build a move-day checklist for anything unboxed, fragile, high-value or needed the first night.",
  },
  {
    level: 3,
    title: "Planning the first night",
    icon: "moving-fragile",
    prompt:
      "Use our box photos, room dimensions and timeline to plan the first night. What’s fragile and still unboxed?",
  },
  {
    level: 3,
    title: "Splitting the load",
    icon: "moving-truck",
    prompt:
      "Compare my two load options against the saved sizes and weights. Flag missing measurements before you suggest assignments.",
  },
];

export const moreMovingPrompts: MovingPrompt[] = [
  {
    level: 1,
    title: "Starting a move",
    icon: "moving-truck",
    prompt:
      "Create a move from Nashua, New Hampshire to Tucson, Arizona with my Ram truck, Toyota Tundra, trailer, and moving company shipment.",
  },
  {
    level: 2,
    title: "Logging a packed box",
    icon: "moving-box",
    prompt:
      "Add this packed office box with these photos, dimensions, weight, and the contents I describe.",
  },
  {
    level: 2,
    title: "Adding items from photos",
    icon: "photo-library",
    prompt:
      "Add these photos as inventory in the Den. Estimate obvious fields, choose confidence from the evidence, and tell me what needs measuring later.",
  },
  {
    level: 3,
    title: "Selling what stays behind",
    icon: "moving-inventory",
    prompt:
      "Find everything marked sell and draft Facebook Marketplace titles, descriptions, price ranges, and research notes.",
  },
  {
    level: 3,
    title: "Handing off to movers",
    icon: "share-action",
    prompt:
      "Help me prepare a mover packet with destination rooms and handling notes. Leave out values, serials, private notes and sensitive photos, and let me review it before sharing.",
  },
];
