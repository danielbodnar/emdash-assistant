# Design

## Context

See proposal.md for why. This builds on `add-admin-assistant` (not archived; its design.md Log holds the decisions this change relies on):

- Chat runs in the injected Astro endpoint (`/_emdash-assistant/chat`), which reads `locals.user` and `locals.emdash`.
- Content tools call EmDash's MCP route handler in-process (`emdash/internal/routes/api/mcp`) as the signed-in user.
- Provider keys live in AI Gateway `provider_configs` or EmDash encrypted settings (`src/secrets/settings-key.ts`).
- Tools that change the live site use AI SDK v7 `toolApproval`, signed with `ASSISTANT_APPROVAL_SECRET`. Without the secret those tools aren't offered.
- Plugin routes buffer responses and run in plugin context (`ctx.storage`, `ctx.settings`), without `locals`.

Checked against the installed packages on 2026-12-06:

| Need | Installed API |
| --- | --- |
| MCP client | `createMCPClient({ transport: { type: "http" \| "sse", url, headers, redirect: "error", fetch } })` from `@ai-sdk/mcp@2.0.110`; `tools()`, `listTools()`, `callTool()`, `toolsFromDefinitions()`, `close()`. `RequestOptions` has `signal`, `timeout`, `maxTotalTimeout`. stdio is a separate export (`@ai-sdk/mcp/mcp-stdio`) and isn't used. |
| Native search | `anthropic.tools.webSearch_20260318({ maxUses, allowedDomains, blockedDomains })`, `openai.tools.webSearch(...)`, `google.tools.googleSearch({})` (tool key must be `google_search`). All provider-executed. |
| Slash commands | `ComposerPrimitive.TriggerPopover` and `unstable_useSlashCommandAdapter` in `@assistant-ui/react@0.15.38` (marked experimental). |
| Markdown | `MarkdownTextPrimitive` from `@assistant-ui/react-markdown@0.14.26`: react-markdown options plus `components.SyntaxHighlighter`, `components.CodeHeader`, `componentsByLanguage`, `smooth`, `defer`, `preprocess`. No `rehype-raw`, so raw HTML stays text. |
| Plugin storage | `definePlugin({ storage: { <name>: { indexes, uniqueIndexes } } })` gives `ctx.storage.<name>` (`StorageCollection`: get, put, delete, query, count, getMany, compareAndSet). Descriptor `storage` takes single-field indexes only. Outside plugin context: `new PluginStorageRepository(db, pluginId, collection, indexes)` from `emdash`. |
| Plugin MCP tools | `locals.emdash.getEnabledPluginMcpTools()` returns `{ pluginId, name, mcpName, description, destructive, permission }` for tools an admin enabled for MCP in EmDash. The MCP server names them `pluginToolName(pluginId, name)` (`<pluginId>__<name>` for MCP-safe ids). `tools/list` has their JSON input schemas and `destructiveHint`. |
| Admin theme | The admin sets `data-mode="light" \| "dark"` on `document.documentElement`. |

## Goals / Non-Goals

**Goals:**

- One request path: the chat handler asks each tool source for tools and approval rules, merges them, and closes what it opened.
- Every new secret is write-only, encrypted, and never in a response, a log or an error.
- Every new tool that can change something needs approval by default.
- Each feature is a set of pure modules with tests, plus thin I/O at the edges, so seven builders can work in parallel.

**Non-Goals:**

- stdio MCP servers, OAuth for MCP servers, MCP resources, prompts and elicitation.
- Running skill scripts. Skills are text only; `allowed-tools` is kept and shown, not enforced.
- Sharing bundles through a registry. Bundles come from a URL or pasted JSON.
- Persisting chat history.

## Decisions

### Storage layout

| Data | Where | Key |
| --- | --- | --- |
| MCP servers | storage collection `mcpServers` | id; unique `name`; indexes `bundleId`, `enabled` |
| Skills (body and files in one record) | storage collection `skills` | id; unique `name`; indexes `bundleId`, `enabled` |
| Presets | storage collection `presets` | id; unique `command`; indexes `bundleId`, `enabled` |
| Bundles | storage collection `bundles` | id; unique `name`; index `enabled` |
| Web search settings | plugin setting `webSearch` | one JSON value |
| Plugin tool access | plugin setting `pluginTools` | one JSON value |
| Secrets | plugin settings `secret.<name>` (AES-GCM envelope from `encryptPluginSetting`) and `secretMeta.<name>` (`{ updatedAt }`) | `mcp.<serverId>`, `search.<api>` |

Collections are declared on both the descriptor and `definePlugin`, from one constant (`CONFIG_COLLECTIONS` in `src/types.ts`). The endpoint reads them through `PluginStorageRepository` over `locals.emdash.db`. Every read is parsed with the record's zod schema; rows that don't parse are skipped, not thrown. Skills keep files inside the record, capped at 512 KiB in total, which stays under D1's 2 MB row limit.

Alternatives: one settings JSON blob per feature (no indexes, every write rewrites everything, and concurrent saves clobber each other); KV (`ctx.kv`) records (no unique constraints).

### Secrets

`SecretPort` (`src/types.ts`) over encrypted plugin settings, the same envelope `settings-key.ts` uses: `put`, `status`, `get` (server only), `delete`. Names are validated (`SECRET_NAME_PATTERN`). Routes return `SecretStatus` only. Logs carry error names, never values.

### Routes

All extension routes are plugin routes with `permission: "plugins:manage"`, re-checked in the handler like the existing settings routes. Each feature exports `ExtensionRoutes` (plain handlers over `ExtensionRouteDeps`); `src/settings/extension-routes.ts` adapts them to `PluginRoute` and maps `PortError`s to route errors.

| Route | Methods | Owner |
| --- | --- | --- |
| `mcp/servers` | GET list with secret status, POST upsert | mcp |
| `mcp/servers/delete` | POST `{ id }` | mcp |
| `mcp/servers/secret` | POST `{ id, value }` (empty value deletes) | mcp |
| `mcp/servers/test` | POST `{ id }` → tools | mcp |
| `skills` | GET summaries, POST upsert (paste) | skills-presets |
| `skills/get` | POST `{ id }` → full record | skills-presets |
| `skills/delete` | POST `{ id }` | skills-presets |
| `skills/import` | POST `{ url }` | skills-presets |
| `presets` | GET, POST upsert | skills-presets |
| `presets/delete` | POST `{ id }` | skills-presets |
| `bundles` | GET | bundles |
| `bundles/preview` | POST `{ url }` or `{ manifest }` → plan | bundles |
| `bundles/install` | POST `{ url }` or `{ manifest }` | bundles |
| `bundles/toggle` | POST `{ id, enabled }` | bundles |
| `bundles/uninstall` | POST `{ id }` | bundles |
| `plugin-tools` | GET access, POST access | plugin-tools |
| `web-search` | GET settings with key status, POST settings | web-search |
| `web-search/key` | POST `{ api, value }` | web-search |

The plugin tool catalog needs `locals.emdash`, which plugin routes don't have. The integration injects a second endpoint at `${chatPath}/plugin-tools` (GET, `plugins:manage`, same guard as the chat endpoint). The admin gets its path from `ClientOptions.pluginToolsPath`.

### Chat request flow

```
POST chat
  guard → rate limit → settings → role → body → model auth
  ExtensionContext (user, provider, config, secrets, env, fetch, signal, enabled bundles, plugin tools port)
  tool sources, in parallel, each with a time budget:
    content + github (existing)
    mcp        → ToolContribution
    skills     → ToolContribution (+ instructions: skill list)
    plugins    → ToolContribution
    web        → ToolContribution (+ instructions: untrusted web content)
    bundles    → ToolContribution (instructions only: bundle system prompts)
  merge: drop name clashes, cap total tools, approval = union of each source's set
  no approval secret → drop every tool in the approval set
  streamText(... toolApproval from the merged set ...)
  onFinish / onError / abort → close every contribution
```

A source that fails or times out contributes nothing plus one instruction line saying it is unavailable, and the reply still streams. `APPROVAL_REQUIRED` stays for the built-in tools; extension approval comes from each `ToolContribution.approval`.

### Tool naming

- MCP: `mcp__<server>__<tool>`, tool part sanitised to `[A-Za-z0-9_-]`, whole name at most 64 characters (OpenAI's limit; Anthropic allows 128). Server names are limited to 24 characters to leave room.
- Plugin tools: `plugin__<mcpName>`, same sanitising and limit. `mcpName` is EmDash's `pluginToolName`.
- Skills: `loadSkill`, `readSkillFile`. Web: `webSearch`, `readPage`, or the provider's native key (`web_search`, `google_search`).
- Built-in names (`TOOL_NAMES`) win any clash; extension tools with a clashing name are dropped.

### MCP clients

One client per enabled server per request, opened in parallel with a connect timeout (5 s). Headers: the stored auth header under the admin's header name (default `Authorization`). `redirect: "error"`. A wrapped `fetch` adds the request's abort signal and a per-request timeout. Tools come from `listTools()`, filtered by the admin's allowlist, then `toolsFromDefinitions()`, then re-keyed to the namespaced names, with `execute` wrapped to cap time (20 s) and result size (32 KiB of text). Server-provided `readOnlyHint` is shown in the admin and never trusted for approval.

Alternative: a persistent client per isolate. Rejected: MCP sessions would outlive the request and the user who opened them.

### Skills

Front matter is parsed with `yaml` in its core schema with `maxAliasCount` low, mapping required. The body is everything after the closing `---`. GitHub import resolves `github.com/<owner>/<repo>/{tree,blob}/<ref>/<path>` and `raw.githubusercontent.com/<owner>/<repo>/<ref>/<path>`, lists the folder with the unauthenticated contents API, and downloads text files through `download_url` on `raw.githubusercontent.com`. Limits: 50 files, 64 KiB per file, 512 KiB in total, 20 s overall. Nested folders one level deep.

### Presets

The composer uses `ComposerPrimitive.TriggerPopover` with `unstable_useSlashCommandAdapter` (`char="/"`). The command's `execute` sets the composer text to `expandPreset(preset)`. Enabled presets reach the chat page in `ChatStatus.presets`, so editors don't need the admin-only routes. If the experimental API misbehaves in the admin, the fallback is a small listbox driven by `presetMatches()`; the pure functions stay the same.

### Bundles

`bundleManifestSchema` (strict zod objects) validates; a second pass rejects secret-like keys anywhere and URLs with userinfo. Install is planned first (pure: manifest + current records → creates, replaces, clashes), then applied. Storage has no multi-collection transaction, so apply writes components first and the bundle record last; on failure it deletes what it wrote. Components carry `bundleId`. A record is active when it's enabled and its bundle (if any) is enabled (`isActive` in `src/types.ts`).

### Plugin tools

The catalog comes from `getEnabledPluginMcpTools()`; input schemas from an in-process `tools/list`. Calls are in-process `tools/call` with the user's locals, as the content port does. Access lives in the `pluginTools` setting; a plugin missing from it is off. EmDash's own scope and permission checks run on every call.

### Web search

`auto`: native when `nativeSearchTool(provider)` returns one, else the API backend when its key is set. Native tools get `maxUses` from the per-request cap where the provider supports it. `webSearch` counts calls per request in a closure. `readPage` uses `POST /accounts/{id}/browser-rendering/markdown` when `CF_ACCOUNT_ID` and `CF_API_TOKEN` are set, else `safeFetch` and an HTML-to-text pass. `safeFetch` checks every URL with `checkPublicUrl` (`src/net/url-policy.ts`), follows at most three redirects manually, sends `credentials: "omit"` and no auth headers, and streams the body up to the byte cap.

### Markdown

`MarkdownTextPrimitive` with `remark-gfm` always. `remark-math` and `rehype-katex` (with KaTeX CSS) load through a dynamic import the first time a message contains math delimiters; until then math shows as text. Code blocks use `react-shiki/web` through `React.lazy`, theme from the admin's `data-mode`. Mermaid loads through a dynamic import, `securityLevel: "strict"`, and renders only once the fence is closed; its SVG output (sanitised by mermaid's strict mode) is the one place HTML is inserted. A `urlTransform` enforces the link and image rules. User messages keep the existing plain-text renderer.

### Settings pages

One sidebar page, "Assistant settings" (`/settings`), with an in-page navigation list and one section shown at a time, selected by the URL hash. Seven sidebar entries would crowd the plugin area, and EmDash looks plugin pages up by exact path. Shared form parts (field, secret field, toggle, save bar, status line) live in `src/admin/settings/`. Each section calls its routes through `createRouteClient()`.

### Capabilities

`network:request:unrestricted` replaces `network:request` with `allowedHosts: ["api.cloudflare.com"]`. Native plugins call `fetch` directly, so the manifest is a declaration, not a sandbox; declaring the real reach is the honest option.

## Risks / Trade-offs

- [A prompt-injected page or MCP result asks the model to act] → Approval is server-side and signed; web and MCP text is marked untrusted in the prompt; MCP and plugin tools need approval by default.
- [SSRF through `readPage`, MCP URLs or bundle URLs] → `checkPublicUrl` on every URL and redirect, default ports only, no credentials. Workers can't resolve DNS before fetching, so a public name that resolves to a private address isn't caught here; Cloudflare's egress doesn't route to private networks, which limits it.
- [An MCP server is slow or hangs] → Connect and call timeouts, a time budget for tool sources, and the reply streams without that server.
- [Experimental assistant-ui APIs change] → Exact pins; the preset logic is pure and the menu has a listbox fallback.
- [Bundle install fails halfway] → Plan before apply; components first, bundle record last; best-effort cleanup on failure; reinstall replaces by bundle id.
- [Large dependencies in the admin bundle] → mermaid, KaTeX and shiki load only when a message needs them.
- [EmDash internal MCP route and `getEnabledPluginMcpTools` change] → Contract tests against the installed EmDash, as for the content port.
- [Provider-executed search through AI Gateway] → Native tools ride on the vendor model, so they work through `createAI`. Not yet run against a live gateway.

## Migration Plan

No data migration: the new collections and settings start empty, and the existing `provider` setting and key storage are unchanged. Rollback is removing the package version; the extra storage rows and settings stay inert.

## Log

- 2026-12-06 [done] Checked the APIs above against the installed packages: `@ai-sdk/mcp@2.0.110`, `@ai-sdk/anthropic@4.0.115`, `@ai-sdk/openai@4.0.130`, `@ai-sdk/google@4.0.133`, `@assistant-ui/react@0.15.38`, `@assistant-ui/react-markdown@0.14.26`, `emdash@1.7.0`.
- 2026-12-06 [done] Added dependencies after scoring with Socket: `@ai-sdk/mcp`, `@assistant-ui/react-markdown`, `remark-gfm`, `remark-math`, `rehype-katex`, `katex`, `mermaid`, `react-shiki`, `yaml`. Supply chain and vulnerability are 98 or higher for all. Scores and notes are in `.tmp/deps/scores.md`.
- 2026-12-06 [changed] `katex` overridden to 0.19.1. `rehype-katex@7` and `micromark-extension-math` pin `^0.16`, which `bun audit` flags (GHSA-238p-pmpm-9mq7, low).
- 2026-12-06 [dropped] `@assistant-ui/react-syntax-highlighter`: it needs `react-syntax-highlighter` and Prism or highlight.js. `react-shiki/web` is smaller and renders without `innerHTML`.
- 2026-12-06 [dropped] `streamdown`: it brings its own UI instead of plugging into `MarkdownTextPrimitive`.
- 2026-12-06 [done] Plugin tool catalog goes through a second injected endpoint, because plugin routes have no `locals.emdash`.
- 2026-12-06 [done] No MODIFIED deltas: `admin-chat`, `provider-settings`, `assistant-tools` and `code-proposals` requirements are unchanged. Those capabilities exist only in the unarchived `add-admin-assistant` change.
- 2026-12-06 [todo] `npm audit` can't run without a `package-lock.json`; `bun audit` against public npm is clean.
- 2026-12-06 [done] Shared contract in `src/types.ts` (records, `ConfigStore`, `SecretPort`, `ExtensionRoutes`, `ToolSource`), `src/net/url-policy.ts` and `src/net/safe-fetch.ts` with tests, in-memory fakes in `src/config/test-fixtures.ts`, and stubs for every feature module. `ClientOptions` gained `pluginToolsPath` and `ChatStatus` gained `presets`.
- 2026-12-06 [done] Integration: every extension source is wired into the chat endpoint, with a time budget, approval merge, and MCP clients closed on finish, error and abort. One failing source loses its tools and the model is told.
- 2026-12-06 [changed] The earlier entry said `code-proposals` and `assistant-tools` were unchanged. A review of the first run changed both: `publishEntry` takes the reviewed `rev` and `title` and refuses if the entry changed, and code proposals write only the paths in a new `codePaths` setting (default `src/**`, `seed/**`, `public/**`) behind a fixed denylist (`src/github/path-policy.ts`). Those requirements live in `add-admin-assistant`, so its specs need the matching update before archiving.
- 2026-12-06 [done] A code proposal retried after a failed commit or pull request picks up the branch it left: it commits again when the branch has no commits, opens the pull request when the branch holds exactly the proposed files, and refuses otherwise.
- 2026-12-06 [todo] Browser checks: 2.4 (settings at 390, 1440 and 3840 wide, light and dark), 3.2 (markdown scenarios), 5.3 (preset menu by keyboard), and 9.5 on the theway.sh preview.
- 2026-12-07 [done] Changing an MCP server's host now deletes its auth secret before the new URL is saved. Before, a failed delete after the save left the old credential paired with the new host. Regression test in `src/mcp/routes.test.ts`.
- 2026-12-07 [done] Deployed to knownastheway.com through knownastheway/theway.sh#25 at `9658cbb`. Signed out, the chat route and the plugin-tools route answer 401 in production and on the preview. The browser checks in the entry above are still open.
