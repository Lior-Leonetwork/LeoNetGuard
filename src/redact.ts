export const REDACTED = "***";

// Flag names that carry a secret: --api-key, --token, --client_secret, --auth-token ...
// Anchored on word parts so --author, --keyboard and --tokenizer do not match.
const SECRET_FLAG = /(?:^|[-_])(?:key|token|secret|password|passwd|pwd|credentials?|bearer)$|api[-_]?key|auth[-_]?token/i;

// Well-known key formats: OpenAI-style, GitHub, Slack, AWS, JWT, Google.
const SECRET_VALUE =
  /^(?:sk-[A-Za-z0-9_-]{16,}|ghp_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|xox[abprs]-[A-Za-z0-9-]{10,}|AKIA[0-9A-Z]{16}|eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{5,}|AIza[0-9A-Za-z_-]{30,})$/;

export function isSecretFlag(flag: string): boolean {
  return SECRET_FLAG.test(flag.replace(/^-+/, ""));
}

export function looksSecret(value: string): boolean {
  return SECRET_VALUE.test(value);
}

/** Hide userinfo and every query value. URLs with neither are returned unchanged. */
export function redactUrl(url: string): string {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return url;
  }
  if (!u.username && !u.password && !u.search) return url;
  const auth = u.username || u.password ? `${REDACTED}@` : "";
  const query = [...u.searchParams.keys()].map((k) => `${k}=${REDACTED}`).join("&");
  return `${u.protocol}//${auth}${u.host}${u.pathname}${query ? `?${query}` : ""}${u.hash}`;
}

/** A copy of args that is safe to print. */
export function redactArgs(args: string[]): string[] {
  const out: string[] = [];
  let redactNext = false;
  for (const arg of args) {
    const isFlag = arg.startsWith("-");
    if (redactNext && !isFlag) {
      out.push(REDACTED);
      redactNext = false;
      continue;
    }
    redactNext = false;

    const eq = isFlag ? arg.indexOf("=") : -1;
    if (eq > 0) {
      const flag = arg.slice(0, eq);
      const value = arg.slice(eq + 1);
      out.push(isSecretFlag(flag) || looksSecret(value) ? `${flag}=${REDACTED}` : arg);
    } else if (isFlag) {
      out.push(arg);
      redactNext = isSecretFlag(arg);
    } else if (looksSecret(arg)) {
      out.push(REDACTED);
    } else if (/^https?:\/\//i.test(arg)) {
      out.push(redactUrl(arg));
    } else {
      out.push(arg);
    }
  }
  return out;
}
