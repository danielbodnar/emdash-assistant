## Why

Some admin requests are too long or too code-heavy for one chat turn in a Worker: refactoring templates, running the site's tests, building a migration, editing several files and opening a pull request. Claude Managed Agents run those in a hosted sandbox with bash, file tools, web access, MCP servers and skills, and stream events back. The assistant can hand a task to one and show its progress in the same chat.

## What changes

- New **Managed agent** mode in the chat. An editor picks it per message, or the model hands off through a `delegateToManagedAgent` tool that needs approval.
- The Worker talks to the Managed Agents REST API with `fetch` (beta header `managed-agents-2026-04-01`). No SDK on the request path.
- Agent definitions are synced from the assistant's settings: model, system prompt, enabled skills, MCP servers and built-in toolset policy. Changes create new agent versions; sessions pin a version.
- MCP server credentials are stored in an Anthropic vault created by the plugin, never on the agent definition.
- The site repository mounts as a `github_repository` resource with the fine-grained token. Pushes go to `assistant/*` branches only, and the same path allowlist applies before a pull request is opened.
- Session events map onto the AI SDK UI message stream, so text, tool calls and results render in the existing chat with markdown.
- Permission requests (`always_ask` tools) render as the existing approval cards and answer with `user.tool_confirmation`.
- Every session has a spend budget (default US$2, admin-configurable) and a wall-clock cap. Admins can stop a running session.
- New admin page: **Managed agents** — on/off, API key (write-only), environment networking, default budget, toolset permission policies, and a list of recent sessions with status, cost and a stop button.

## Capabilities

### New

- `managed-agents`: running chat tasks as Claude Managed Agent sessions.

### Modified

- None. Depends on `add-assistant-extensions` (settings shell, MCP servers, skills, path allowlist, markdown) being merged first.

## Impact

- New code under `src/managed-agents/` and `src/admin/managed-agents/`.
- New plugin storage collection for session records (id, user, status, cost, created).
- New settings: Anthropic key (shared with the provider key when it's an Anthropic key), vault id, environment id, agent id and version.
- Cost: billed to the Anthropic account per session. Not available on Workers AI or other providers.
- Managed Agents are not eligible for ZDR or HIPAA, and transcripts persist on Anthropic until deleted. The settings page says so, and sessions are deleted after a configurable retention period (default 30 days).
