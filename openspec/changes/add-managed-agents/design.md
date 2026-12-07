## Context

Managed Agents is a beta Claude API product. The reference below was read from platform.claude.com/docs/en/managed-agents on 2026-12-06. Re-check it before building; beta shapes change.

| Need | API |
| --- | --- |
| Agent definition | `POST /v1/agents`, `POST /v1/agents/{id}` (new version per change, `version` for optimistic concurrency) |
| Sandbox | `POST /v1/environments` with `config: {type: "cloud", networking, packages}` |
| Session | `POST /v1/sessions` with pinned `{type: "agent", id, version}`, `environment_id`, `resources`, `vault_ids`, `budget` |
| Send | `POST /v1/sessions/{id}/events` with `{events: [...]}`: `user.message`, `user.interrupt`, `user.custom_tool_result`, `user.tool_confirmation` |
| Stream | `GET /v1/sessions/{id}/events/stream?event_deltas[]=agent.message`, opened before the first send |
| History | `GET /v1/sessions/{id}/events` |
| Credentials | `POST /v1/vaults`, `POST /v1/vaults/{id}/credentials` (`static_bearer`, `mcp_oauth`) |
| Repo | session resource `{type: "github_repository", url, authorization_token, mount_path, checkout}` |
| Cleanup | `POST /v1/sessions/{id}/archive`, `DELETE /v1/sessions/{id}` (interrupt first) |

Headers: `x-api-key`, `anthropic-version`, `anthropic-beta: managed-agents-2026-04-01`.

## Decisions

1. **Plain `fetch`, not the SDK.** The SDK's streaming client isn't documented to run in Workers. A small typed client (`src/managed-agents/client.ts`) with zod-parsed events is enough and keeps the bundle small.
2. **Event adapter is ours.** There's no official AI SDK adapter. Mapping:
   - `event_start` for `agent.message` → `text-start`; `event_delta` content text → `text-delta`; buffered `agent.message` → `text-end` (authoritative text replaces the deltas if they differ).
   - `agent.tool_use`, `agent.mcp_tool_use` → `tool-input-available`; `agent.tool_result`, `agent.mcp_tool_result` → `tool-output-available`.
   - `agent.custom_tool_use` → run the matching assistant tool in the Worker as the signed-in user, reply with `user.custom_tool_result`.
   - `session.status_idle` with `requires_action` for a confirmation → approval card; the answer sends `user.tool_confirmation`.
   - `session.status_idle` `end_turn` → `finish`; `budget_reached` → finish with a notice; `session.error` → error part with a safe message.
   - `session.usage` → stored cost on the session record.
3. **Site content tools as custom tools.** The sandbox can't reach EmDash as the user. Content tools (read, draft, publish with approval) are exposed as `custom` tools and executed in the Worker through the existing in-process MCP port, so EmDash's role checks still apply.
4. **Long sessions outlive a request.** A Worker request can't hold a stream for an hour. The chat request streams while the client is connected. A Durable Object (`ManagedSessionDO`, one per session) owns the upstream stream, records events, answers custom tool calls, and lets the chat reattach. Without the DO binding, sessions are capped at the request's lifetime and the mode is labelled short-only.
5. **Approvals.** Built-in toolset defaults to `always_ask` for `bash`, `write` and `edit`, and `always_allow` for `read`, `glob`, `grep`, `web_search` and `web_fetch`. MCP toolsets stay `always_ask` unless the admin marked the tool safe in MCP settings. Custom write tools keep their existing approval rules.
6. **Repo access.** Only when code proposals are configured. The token is the same fine-grained token, rotated through `POST .../resources/{rid}` when it changes. Before the agent opens a pull request (custom tool `openPullRequest`, not the GitHub MCP server), the Worker checks the branch prefix `assistant/` and the path allowlist and denylist against the compare diff.
7. **Networking.** Environment uses `limited` networking with `allow_package_managers: true`, `allow_mcp_servers: true`, and `allowed_hosts` for the site's origin. Admin can widen it.
8. **Budget and retention.** Default `max_list_cost` 200 cents per session, admin max 2000. A cron hook archives and deletes sessions older than the retention period.

## Risks

- Beta API: version the client, keep shapes in one zod module, and fail closed on unknown required fields.
- Prompt injection from web or repo content: the sandbox can run code, but it can't publish or merge. Publishing goes through custom tools with approval; merging isn't offered.
- Cost: budget per session, rate limit per user, and the sessions page shows spend.

## Log

- 2026-12-06 [todo] Proposed after the API research. Build after `add-assistant-extensions` merges.
