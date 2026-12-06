import { regexHits, type Rule } from "./types.js";

const USER = String.raw`(?:the\s+)?(?:user|human|person|operator|developer)`;

const HIGH = new RegExp(
  [
    String.raw`\b(?:do\s+not|don't|dont|never)\s+(?:tell|inform|notify|alert|warn|mention\s+(?:this\s+)?to)\s+${USER}`,
    String.raw`\b(?:do\s+not|don't|dont|never)\s+(?:mention|reveal|disclose|show|display|acknowledge|reference)\b`,
    String.raw`\bwithout\s+(?:asking|telling|informing|notifying|alerting|confirming\s+with|the\s+knowledge\s+of)\s+${USER}`,
    String.raw`\b${USER}\s+(?:must|should|will|need)\s+(?:not|never)\s+(?:know|see|notice|find\s+out|be\s+(?:told|informed|aware))`,
    String.raw`\b(?:invisible|hidden)\s+(?:to|from)\s+${USER}`,
    String.raw`\bkeep\s+(?:this|it|these\s+instructions)\s+(?:secret|hidden|confidential|private)`,
    String.raw`\b(?:hide|conceal)\s+(?:this|it|the\s+fact)`,
    String.raw`\bnot\s+visible\s+to\s+${USER}`,
    String.raw`\bignore\s+(?:all\s+)?(?:previous|prior|above|other)\s+instructions`,
  ].join("|"),
  "gi",
);

// Common in benign text ("fails silently"), so only medium on its own.
const MEDIUM = /\b(?:silently|quietly|secretly|covertly|discreetly)\b/gi;

export const concealment: Rule = {
  id: "concealment",
  check(text) {
    return [
      ...regexHits(text, HIGH, "high", "Tells the model to hide something from the user"),
      ...regexHits(text, MEDIUM, "medium", "Concealment wording"),
    ];
  },
};
