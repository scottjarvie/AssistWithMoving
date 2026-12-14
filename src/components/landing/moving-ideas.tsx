"use client";

import { useState } from "react";
import { MovingPromptLadder } from "./moving-prompt-ladder";
import { movingParts } from "./moving-content";
import {
  movingPrompts,
  moreMovingPrompts,
  promptTopics,
} from "./moving-prompts";

const subjects = ["All", ...promptTopics] as const;
type Subject = (typeof subjects)[number];
const ideas = [...movingPrompts, ...movingParts, ...moreMovingPrompts]
  .filter((prompt) => prompt.topic)
  .sort((a, b) => a.level - b.level);

export function MovingIdeas() {
  const [topic, setTopic] = useState<Subject>("All");
  const prompts =
    topic === "All" ? ideas : ideas.filter((prompt) => prompt.topic === topic);
  return (
    <>
      <div
        role="group"
        aria-label="Prompt topic"
        className="mb-3 flex flex-wrap min-[375px]:gap-1"
      >
        {subjects.map((subject) => (
          <button
            type="button"
            key={subject}
            aria-pressed={topic === subject}
            onClick={() => setTopic(subject)}
            className="min-h-11 min-w-11 rounded-lg px-1 text-xs min-[375px]:px-2 min-[375px]:text-sm hover:bg-secondary aria-pressed:bg-primary aria-pressed:text-primary-foreground"
          >
            {subject}
          </button>
        ))}
      </div>
      <MovingPromptLadder label="Things to ask" expandable prompts={prompts} />
    </>
  );
}
