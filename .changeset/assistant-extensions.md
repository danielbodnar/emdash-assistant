---
"emdash-assistant": minor
---

Add extensions and harden approvals.

- Settings sections for MCP servers, Agent Skills, presets, bundles, other plugins' tools and web search. MCP and search secrets are write-only.
- Web search through the provider's own tool or Brave, Tavily or Exa, and a `readPage` tool. Web and MCP content reaches the model marked as untrusted.
- Replies render as Markdown.
- Approval cards show every file and its contents for a code proposal, and the title and revision for a publish. Publish refuses if the entry changed after the request.
- Code proposals only write the paths in settings (default `src/**`, `seed/**`, `public/**`). Package, lock, build, agent and CI files, `scripts/` and root dotfiles are always refused.
- A code proposal retried after a failed commit or pull request picks up its branch instead of failing.
- `publishEntry` now takes the reviewed `rev` and `title`.
