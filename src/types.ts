export type ClientName = "claude-desktop" | "cursor" | "claude-code" | "vscode" | "custom";

/** Where a server entry came from. `project` configs can arrive with a cloned repo. */
export type ConfigScope = "user" | "project" | "explicit";

export interface ServerSpec {
  /** Stable id used as the baseline key: `<client>:<serverName>`, plus `@<folder>` for project configs */
  id: string;
  client: ClientName;
  name: string;
  /** Config file this server was read from */
  source: string;
  scope: ConfigScope;
  transport: "stdio" | "http";
  command?: string;
  args?: string[];
  env?: Record<string, string>;
  cwd?: string;
  url?: string;
  headers?: Record<string, string>;
}

export interface DefinitionEntry {
  hash: string;
  raw: unknown;
}

export interface Snapshot {
  serverId: string;
  specHash: string;
  tools: Record<string, DefinitionEntry>;
  prompts: Record<string, DefinitionEntry>;
}

export interface BaselineServer {
  specHash: string;
  approvedAt: string;
  tools: Record<string, DefinitionEntry>;
  prompts: Record<string, DefinitionEntry>;
}

export interface Baseline {
  version: 1;
  servers: Record<string, BaselineServer>;
  /** serverId -> consent hash (launch spec, env and header values) of project-config servers the user allowed LeoNetGuard to start */
  trusted?: Record<string, string>;
}

export type Severity = "low" | "medium" | "high";

export interface Finding {
  rule: string;
  severity: Severity;
  message: string;
  /** The matched text (hidden characters made visible) */
  match: string;
  serverId: string;
  kind: "tool" | "prompt" | "config";
  name: string;
  /** JSON path of the field inside the definition, e.g. `inputSchema.properties.a.description` */
  field: string;
}
