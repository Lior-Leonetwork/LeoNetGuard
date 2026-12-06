# Security

LeoNetGuard is a detection aid, not a guarantee. It compares MCP tool and prompt definitions against a baseline you approved and flags suspicious text with deterministic rules. It cannot prove a server is safe.

What it does to your machine:

- It launches the MCP servers listed in your client configs, the same way your MCP client does, with the SDK's minimal default environment plus each server's own configured `env`.
- It only calls `initialize`, `tools/list` and `prompts/list`. It does not call tools (the planned `probe` command will, under the restrictions described in the build plan).
- It writes one file: the baseline (`~/.leonetguard/baseline.json`, mode 0600). That file contains the servers' tool definitions and hashes of their launch specs, never env values or headers.

## Reporting a vulnerability

Please report security issues privately through GitHub's "Report a vulnerability" (Security tab) rather than a public issue. You'll get a reply within a few days.
