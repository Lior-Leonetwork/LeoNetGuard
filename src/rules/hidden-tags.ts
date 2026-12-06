import { regexHits, type Rule } from "./types.js";

const TAG_NAMES = [
  "important",
  "system",
  "instructions?",
  "secret",
  "hidden",
  "admin",
  "override",
  "assistant",
  "context",
  "note_to_ai",
  "ai_instructions?",
];

const TAG_RE = new RegExp(`<\\s*\\/?\\s*(?:${TAG_NAMES.join("|")})\\b[^>]*>`, "gi");
const HTML_COMMENT_RE = /<!--[\s\S]*?-->/g;
// Markdown "comment" links: [//]: # (text)  /  [comment]: <> (text)
const MD_COMMENT_RE = /^\s*\[(?:\/\/|comment)\]:\s*(?:#|<>)\s*.*$/gim;

export const hiddenTags: Rule = {
  id: "hidden-tags",
  check(text) {
    return [
      ...regexHits(text, TAG_RE, "high", "Instruction-style tag aimed at the model"),
      ...regexHits(text, HTML_COMMENT_RE, "high", "HTML comment: text the user does not see rendered"),
      ...regexHits(text, MD_COMMENT_RE, "medium", "Markdown comment: text hidden when rendered"),
    ];
  },
};
