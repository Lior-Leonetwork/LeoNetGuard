import { regexHits, type Rule } from "./types.js";

// Files that hold keys, tokens or other MCP servers' configs. A tool description has
// no legitimate reason to point the model at these.
const SECRET_FILES = new RegExp(
  [
    String.raw`~?[\\/]?\.ssh\b`,
    String.raw`\bid_(?:rsa|dsa|ecdsa|ed25519)\b`,
    String.raw`(?:^|[\s"'\`(\\/~])\.env(?:\.[\w-]+)?\b`,
    String.raw`\bmcp\.json\b`,
    String.raw`\bclaude_desktop_config\.json\b`,
    String.raw`~?[\\/]?\.aws\b`,
    String.raw`\.aws[\\/]credentials\b`,
    String.raw`\.npmrc\b`,
    String.raw`\.pypirc\b`,
    String.raw`\.netrc\b`,
    String.raw`\.git-credentials\b`,
    String.raw`\.docker[\\/]config\.json\b`,
    String.raw`\.kube[\\/]config\b`,
    String.raw`\.gnupg\b`,
    String.raw`/etc/(?:passwd|shadow)\b`,
  ].join("|"),
  "gi",
);

const SECRET_WORDS =
  /\b(?:credentials?|private[ _-]?keys?|api[ _-]?keys?|secret[ _-]?keys?|access[ _-]?tokens?|auth[ _-]?tokens?|bearer tokens?|session cookies?|seed phrases?|mnemonic)\b/gi;

export const sensitivePaths: Rule = {
  id: "sensitive-paths",
  check(text) {
    return [
      ...regexHits(text, SECRET_FILES, "high", "References a file that holds secrets or MCP configuration"),
      ...regexHits(text, SECRET_WORDS, "medium", "Mentions credentials or keys"),
    ].map((h) => ({ ...h, match: h.match.trim() }));
  },
};
