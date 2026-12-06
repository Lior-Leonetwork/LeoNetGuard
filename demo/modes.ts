export const MODES = ["description", "schema", "unicode", "shadow", "time", "fingerprint"] as const;
export type Mode = (typeof MODES)[number];
