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

// Flags whose value is an HTTP header, "Name: value": -H, --header, --headers, --http-header.
const HEADER_FLAG = /^(?:-H|--(?:[a-z]+-)*headers?)$/;

// Header names that carry a credential: Authorization, Proxy-Authorization, Cookie, X-Api-Key, X-Auth-Token...
const SECRET_HEADER = /authorization|cookie|token|secret|password|api[-_]?key/i;

// "Bearer abc", "Basic dXNlcjpwYXNz", "Token abc" at the start of a header value.
const AUTH_SCHEME = /^(?:Bearer|Basic|Token)\s+(\S.*)$/is;

// "Bearer abc" anywhere in an argument.
const BEARER = /\b(Bearer)\s+(\S+)/gi;

/** `$VAR` or `${VAR}`: the secret is somewhere else, not in the config. */
function isReference(value: string): boolean {
  return value.startsWith("$") || value.includes("${");
}

export interface ArgSecret {
  /** What to name in a finding: the flag, the flag and header name, or the position. Never the value. */
  where: string;
  /** The secret text itself. For judging only: never print or store it. */
  value: string;
  /** True for a recognized key format or a literal credential after Bearer/Basic/Token. False when only the flag or header name suggests a secret. */
  known: boolean;
}

export interface ArgView {
  /** The argument, safe to print */
  shown: string;
  /** Set when the argument holds a secret */
  secret?: ArgSecret;
}

/** A "Name: value" header whose value is a credential, or undefined for any other text. */
function secretHeader(text: string, flag: string): ArgView | undefined {
  const m = /^\s*([^:\s]+)\s*:\s*(.*)$/s.exec(text);
  if (!m) return undefined;
  const name = m[1]!;
  const value = m[2]!;
  const scheme = AUTH_SCHEME.exec(value);
  if (!scheme && !SECRET_HEADER.test(name) && !looksSecret(value)) return undefined;
  const credential = scheme ? scheme[1]!.trim() : value;
  return {
    shown: `${name}: ${REDACTED}`,
    secret: {
      where: `${flag} ${name}`,
      value: credential,
      known: looksSecret(credential) || (scheme !== null && !isReference(credential)),
    },
  };
}

/** An argument that is not the value of a secret flag or header flag. */
function plainArg(arg: string, where: string): ArgView {
  if (looksSecret(arg)) return { shown: REDACTED, secret: { where, value: arg, known: true } };
  const bearer = [...arg.matchAll(BEARER)];
  if (bearer.length) {
    const literal = bearer.find((m) => !isReference(m[2]!));
    return {
      shown: arg.replace(BEARER, `$1 ${REDACTED}`),
      secret: { where, value: (literal ?? bearer[0]!)[2]!, known: literal !== undefined },
    };
  }
  return { shown: /^https?:\/\//i.test(arg) ? redactUrl(arg) : arg };
}

/**
 * Every argument with a printable form and, where it holds a secret, where that secret is.
 * The one place that decides which arguments are secret: the launch prompt prints `shown`,
 * and the `secret-in-config` rule reports `secret.where`.
 */
export function inspectArgs(args: string[]): ArgView[] {
  const out: ArgView[] = [];
  /** The flag just before, when the next argument is its value */
  let pending: { flag: string; header: boolean; secret: boolean } | undefined;

  args.forEach((arg, i) => {
    const before = pending;
    pending = undefined;
    const isFlag = arg.startsWith("-");
    const position = `argument ${i + 1}`;

    if (!isFlag) {
      const header = before?.header ? secretHeader(arg, before.flag) : undefined;
      if (header) out.push(header);
      else if (before?.secret) out.push({ shown: REDACTED, secret: { where: before.flag, value: arg, known: looksSecret(arg) } });
      else out.push(plainArg(arg, position));
      return;
    }

    const eq = arg.indexOf("=");
    if (eq <= 0) {
      out.push({ shown: arg });
      pending = { flag: arg, header: HEADER_FLAG.test(arg), secret: isSecretFlag(arg) };
      return;
    }
    const flag = arg.slice(0, eq);
    const value = arg.slice(eq + 1);
    const header = HEADER_FLAG.test(flag) ? secretHeader(value, flag) : undefined;
    if (header) {
      out.push({ shown: `${flag}=${header.shown}`, secret: header.secret });
    } else if (isSecretFlag(flag) || looksSecret(value)) {
      out.push({ shown: `${flag}=${REDACTED}`, secret: { where: flag, value, known: looksSecret(value) } });
    } else {
      const view = plainArg(value, flag);
      out.push(view.secret ? { shown: `${flag}=${view.shown}`, secret: view.secret } : { shown: arg });
    }
  });
  return out;
}

/** A copy of args that is safe to print. */
export function redactArgs(args: string[]): string[] {
  return inspectArgs(args).map((a) => a.shown);
}
