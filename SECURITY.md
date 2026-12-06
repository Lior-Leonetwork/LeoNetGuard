# Security

LeoNetGuard is a detection aid, not a guarantee. It compares MCP tool and prompt definitions against a baseline you approved and flags suspicious text with deterministic rules. It cannot prove a server is safe.

What it does to your machine:

- It launches the MCP servers listed in your client configs, the same way your MCP client does, with the SDK's minimal default environment plus each server's own configured `env`. Servers defined in the current folder's configs (`.mcp.json`, `.cursor/mcp.json`, `.vscode/mcp.json`) are started only after you say yes. The prompt shows the config file, the full command resolved to its path, the working directory and the environment (secret-looking values hidden; `NODE_OPTIONS`, `PATH` and similar are always shown). The answer is remembered for that exact launch in that folder, and asked again if the server name, command, arguments, working directory or an environment value changes, or in another folder. Without a terminal, or with `--json`, nothing is started and the server is reported as not verified. `--yes` does not grant launch consent; `--trust-project-configs` skips the question.
- Commands are looked up on `PATH` only, never in the current folder. Servers from home-folder configs that set no working directory start in the home folder; servers from a `--config` file start in that file's folder.
- It only calls `initialize`, `tools/list` and `prompts/list`. It does not call tools (the planned `probe` command will, under the restrictions described in the build plan).
- It writes one file: the baseline (`~/.leonetguard/baseline.json`, mode 0600). That file contains the servers' tool definitions and hashes of their launch specs, and a `trusted` map of server ids to hashes that records launch consent. It never contains env values, secrets or headers.
- Everything a server or config file sends is treated as hostile text: control and invisible characters (and, in names, ids and errors, line breaks) are replaced with visible markers such as `⟦U+001B⟧` before printing, in normal and `--json` output. Terminal control characters in a definition are also a HIGH finding (`control-chars`).
- It refuses remote MCP URLs that resolve to link-local or cloud-metadata addresses and does not follow redirects. A DNS-rebinding window between the check and the connection remains.
- Approvals are conservative: `init` never re-approves a server that changed, and `--yes` on `init` and `approve` refuses servers with HIGH findings unless `--allow-high` is added.
- It reports launch-command problems without printing secrets: `secret-in-config` (a secret in plain text in the command) and `unpinned-package` (an `npx`/`bunx`/`uvx`/`pipx` package without a fixed version).
- List pagination is capped at 100 pages, so a server cannot keep it busy forever.

## Reporting a vulnerability

Please report security issues privately through GitHub's "Report a vulnerability" (Security tab) rather than a public issue. You'll get a reply within a few days.
