# Design

## Context

EmDash 1.7 plugins come in two formats. Sandboxed plugins render Block Kit only. Native plugins can ship React admin components through `admin.entry`. assistant-ui is React, so this is a native plugin.

EmDash plugin routes buffer their responses. A `response: "raw"` route returns `pluginResponse()` with a text or byte body of up to 8 MiB. That rules out streaming. The chat stream needs its own Astro endpoint. EmDash's auth middleware sets `Astro.locals.user`, which the endpoint can check.

Cloudflare Secrets Store bindings are read-only: a Worker can `get()` a secret but can't create one. Creating or rotating a secret needs the Cloudflare API and a token with Secrets Store Edit. [changed 2026-12-06, see Log] ~~Secrets created with the `ai-gateway` scope can be used by AI Gateway as BYOK keys.~~ AI Gateway stores BYOK keys itself through its `provider_configs` API, which keeps them in Secrets Store with the `ai_gateway` scope. The Worker then never reads the provider key.

## Goals and non-goals

Goals:

- One package that works on any EmDash site on Cloudflare Workers.
- A streaming chat in the admin, limited to signed-in users with the right role.
- Provider and model chosen in the admin, not in code.
- Every write the model makes is a draft or needs approval. Code changes arrive as pull requests.

Non-goals:

- Chat on public pages.
- Deploying code directly. Pull requests go through the site's normal review and Workers Builds previews.
- Support tickets. They belong to `emdash-support`.

## Architecture

```
admin page (React, assistant-ui)
  │  useChatRuntime + AssistantChatTransport
  │  POST /_emdash-assistant/chat   (cookie session, X-EmDash-Request: 1)
  ▼
Astro endpoint (injected by the integration)
  │  check locals.user and role, rate limit, size cap
  │  load provider settings (plugin settings / Secrets Store)
  │  streamText({ model, tools, toolApproval, stopWhen })
  ▼
model ── AI Gateway ── Anthropic / OpenAI / Workers AI / ...
  │
  └─ tools ── EmDash content API (read, draft, publish)
           └─ GitHub API (branch, commit, PR)
```

### Package layout

| Path | Role |
| --- | --- |
| `src/index.ts` | `emdashAssistant(options)`: returns the plugin descriptor and the Astro integration |
| `src/plugin.ts` | Native plugin: settings routes, admin pages, capabilities |
| `src/integration.ts` | Astro integration: injects the chat endpoint |
| `src/endpoint/chat.ts` | Streaming endpoint |
| `src/providers/*.ts` | Pure: settings → AI SDK model |
| `src/secrets/*.ts` | Secrets Store API client, encrypted-settings fallback |
| `src/tools/*.ts` | Tool definitions; I/O behind small interfaces so they can be tested |
| `src/admin/index.tsx` | React admin entry: `pages`, plus the chat and settings components |

The mapping and validation code is pure and has tests beside it. I/O stays at the edges.

### Chat endpoint

- Route: `/_emdash-assistant/chat`, injected with `injectRoute`. Keeping it out of `/_emdash/` avoids clashing with EmDash's own catch-all. Resolved 2026-12-06: the auth middleware sets `locals.user` on this path from the session cookie, and the runtime middleware sets `locals.emdash`. The endpoint sets `prerender = false` and makes every check itself, because EmDash treats the path as public. See Log.
- Refuses with 401 when there is no `locals.user`, and 403 when the role is below the configured minimum (default: editor).
- Requires `X-EmDash-Request: 1` and a same-origin `Origin`, as a CSRF check.
- Caps the request body, and rate-limits per user with a Workers rate-limit binding when the host provides one.
- Errors reach the client as a status and a short message. Provider error bodies are not passed through.
- Returns `createUIMessageStreamResponse({ stream: toUIMessageStream({ stream: result.stream }) })`, the AI SDK v7 form.

### Providers and keys

Settings, stored as plugin settings:

| Setting | Values |
| --- | --- |
| `provider` | `anthropic`, `openai`, `google`, `workers-ai`, `openai-compatible` |
| `model` | free text, with suggestions per provider |
| `gateway` | AI Gateway ID, optional |
| `keyStore` | `secrets-store` or `settings` |
| `systemPrompt` | extra site instructions |
| `minRole` | lowest role allowed to chat |

Key storage:

1. `secrets-store`. [changed 2026-12-06, see Log] ~~Available when the Worker has `CF_API_TOKEN` (Secrets Store Edit and AI Gateway Edit) and `CF_ACCOUNT_ID`. The settings page sends the key once. The server writes it to Secrets Store with the `ai-gateway` scope and links it to the gateway as a BYOK key. The value is never stored in D1 or returned to the browser. Requests go through the gateway without a provider key. If the gateway setup turns out to be impossible from the API, fall back to a Worker binding `secrets_store_secrets` read with `get()`, which needs a redeploy to add.~~
   Available when the Worker has `CF_API_TOKEN` (AI Gateway Edit and Secrets Store Edit), `CF_ACCOUNT_ID`, a gateway in the settings, and a provider AI Gateway can hold a key for (Anthropic, OpenAI, Google AI Studio). The settings page sends the key once. The server writes it with `POST /accounts/{account_id}/ai-gateway/gateways/{gateway_id}/provider_configs` (`provider_slug`, `alias: "default"`, `default_config: true`, `secret`), or `PUT .../provider_configs/{id}` to rotate. Status comes from `GET` on the same list (`modified_at`); `secret_preview` isn't passed to the browser. The value is never stored in D1 or returned to the browser. At request time the model is the vendor's AI SDK model with a placeholder key, wrapped in `createAI({ binding: env.AI, id: gateway, byokAlias })` from `agents/models/ai-sdk`. That sends it to the gateway's provider-native endpoint through the `AI` binding, drops the vendor auth header, and sets `cf-aig-byok-alias`. No gateway token is needed in the Worker. The `secrets_store_secrets` binding fallback is dropped.
2. `settings`. EmDash's `secret` settings field, encrypted with `EMDASH_ENCRYPTION_KEY`. It's write-only in the admin.

`workers-ai` needs no key. It uses the `AI` binding, through the gateway when one is set. [changed 2026-12-06] It goes through `createAI` from `agents/models/ai-sdk`, not the deprecated `workers-ai-provider`. `openai-compatible` keeps its key in `settings` only.

### Tools

| Tool | Effect | Gate |
| --- | --- | --- |
| `listCollections`, `getSchema` | read | none |
| `searchContent`, `getEntry` | read | none |
| `listMenus`, `listTerms` | read | none |
| `draftEntry` | creates or updates a draft | none; the draft is visible in the admin |
| `publishEntry`, `unpublishEntry` | changes the live site | approval in chat (`toolApproval`) |
| `proposeCodeChange` | branch, commit and PR on the site's repo | approval in chat; needs `GITHUB_TOKEN` and `repo` configured |

Content tools call EmDash's own API from the server with the signed-in user's identity, so EmDash's role checks still apply. The model never gets more access than the person chatting. Resolved 2026-12-06: the content port calls EmDash's own MCP route handler in-process (`POST` from `emdash/internal/routes/api/mcp`) with the signed-in user's `locals`, so EmDash's `requireRole`, `requireOwnership` and `hasPermission` checks apply. Plugin `ctx.content` was rejected: it acts as the plugin, not the user. See Log.

Approval uses AI SDK v7 server-side tool approval (`toolApproval`), signed with `experimental_toolApprovalSecret` from a Worker secret.

### Code proposals

Default: the GitHub REST API. Read a file tree, create a branch, commit with the Git Data API, open a pull request. The site's Workers Builds then builds a Preview for the branch. This keeps GitHub as the source of truth.

Cloudflare Artifacts (Git on Cloudflare; Workers Builds can deploy from it) is noted as an alternative for sites without GitHub. It isn't built in this change.

## Risks

| Risk | Mitigation |
| --- | --- |
| Prompt injection from content or email makes the model publish | Publishing and code changes need human approval. Drafts are reviewable. |
| A Cloudflare API token in the Worker can write any secret | Scope the token to Secrets Store and AI Gateway on one account, and say so in the README |
| assistant-ui and AI SDK v7 APIs move | Pin exact versions; the tests cover the endpoint wire format |
| Bundle size in the admin | Load the chat page lazily |
| Cost of a paid model | Per-user rate limit, request size cap, `stopWhen: stepCountIs(n)` |

## Open questions

- [resolved 2026-12-06] Does `locals.user` exist on an injected route outside `/_emdash/`? Yes, with conditions. See Log.
- [resolved 2026-12-06] Which API lets the server act on content as the signed-in user? EmDash's MCP handler, called in-process. See Log.
- [resolved 2026-12-06] Can the Secrets Store API associate a secret with an AI Gateway as BYOK, or is that dashboard-only? Yes, through AI Gateway's `provider_configs` API. See Log.

## Log

- 2026-12-06 [done] Q1, `locals.user` outside `/_emdash/`. EmDash's auth middleware (`dist/astro/middleware/auth.mjs`) treats any path outside `/_emdash/api/` and the admin as public. On a public route that isn't prerendered it reads the session cookie and sets `locals.user` when the session is valid. The runtime middleware sets `locals.emdash` for any path starting with `/_emdash`, which includes `/_emdash-assistant`. So the injected route sees both. What EmDash doesn't do there: no 401, no `X-EmDash-Request` CSRF check, no role check. The endpoint does all three itself (401 no user, 403 below `minRole`, 403 without `X-EmDash-Request: 1` or with a foreign `Origin`), plus 413 and 429. Caveat: with external auth (Cloudflare Access), the route relies on the EmDash session rather than re-checking the Access JWT per request. Read from the 1.7.0 source; not yet run against a live site (task 1.1 asks for that).
- 2026-12-06 [done] Q2, content as the signed-in user. Use EmDash's MCP server, called in-process: `import { POST } from "emdash/internal/routes/api/mcp"` (export map `./internal/routes/*`), with a synthetic JSON-RPC `tools/call` request (`Accept: application/json, text/event-stream`) and the real `locals.emdash`, `locals.user` and `cache`. The handler is stateless (MCP SDK 1.32.2 Web Standard transport), so no `initialize` is needed, and it answers with SSE. Its tools apply `requireRole`, `requireOwnership` and `hasPermission`; with no `tokenScopes` (session auth) every scope check passes and the role checks decide. Tools used: `schema_list_collections`, `schema_get_collection`, `search`, `content_get`, `content_create`, `content_update` (needs `_rev`), `content_publish`, `content_unpublish`, `menu_list`, `taxonomy_list_terms`. `draftEntry` never sends `status` or `publishedAt`. Rejected: plugin `ctx.content` (acts with the plugin's capabilities, not the user's role); calling the REST routes over HTTP (needs the cookie and a second request). Risk: an internal export path. Mitigation: the dev dependency is pinned to 1.7.0, a contract test that fails CI if the route moves, and a fallback to the `handleContent*` functions exported from `emdash` with `hasPermission`/`canActOnOwn` checks copied from the REST routes.
- 2026-12-06 [done] Q3, Secrets Store and AI Gateway BYOK. Possible from the API, not dashboard-only. AI Gateway's `provider_configs` endpoints (`GET`/`POST /accounts/{account_id}/ai-gateway/gateways/{gateway_id}/provider_configs`, `PUT .../{id}`) take the key as `secret` and store it in Secrets Store under the `ai_gateway` scope. The token needs AI Gateway Edit and Secrets Store Edit. The gateway must have authentication on. At request time `cf-aig-byok-alias` picks the key (default alias `default`). Over HTTP the request also needs `cf-aig-authorization: Bearer <token>`; through the `AI` binding it doesn't. Not yet run against a live gateway.
- 2026-12-06 [changed] Scope name: `ai_gateway` (the API enum), not `ai-gateway`. Key storage text updated above; the old text is struck through beside it.
- 2026-12-06 [changed] Model calls use `createAI` from `agents/models/ai-sdk` (`agents@0.34.1`). `workers-ai-provider` and `ai-gateway-provider` are deprecated (Cloudflare changelog, 2026-10-21). `createAI` wraps a vendor model object for the gateway's provider-native endpoint, strips the vendor auth header, and sends `byokAlias` as `cf-aig-byok-alias`, so the Worker needs no gateway token. `agents@0.35.0` was skipped: Socket supply-chain score 83.
- 2026-12-06 [dropped] The `secrets_store_secrets` binding fallback. The API route works, and the encrypted-settings store covers deployments without a gateway.
- 2026-12-06 [changed] provider-settings spec, "Secrets Store available" scenario: reworded to the provider_configs mechanism and the `ai_gateway` scope, to match the entries above.
- 2026-12-06 [done] Plugin entry. `createPlugin` (named export, which EmDash's generated plugins module imports) builds the plugin with `definePlugin`: the `settings` (GET, POST) and `key` (POST) routes, both `plugins:manage`, and admin pages `/` and `/settings`. Capabilities are `network:request` for `api.cloudflare.com` only. No `content:*` capability: content runs as the signed-in user through the MCP handler. The pages and capabilities live in `src/manifest.ts`, shared with the descriptor, so `astro.config` loads no EmDash runtime code.
- 2026-12-06 [dropped] `admin.settingsSchema` with a secret field for the encrypted-settings key. EmDash would render its own settings form, and a declared secret field makes `set()` require a plain string, where the key store writes an encrypted envelope plus a separate `updatedAt` record. The assistant's settings page is the only way to set a key.
- 2026-12-06 [changed] The chat page gets the chat path from a second virtual module, `virtual:emdash-assistant/client`, which holds only `{ chatPath }`. The full options module stays server-side, so env var names and the repo aren't in the admin bundle. A separate plugin status route was dropped: GET on the chat path already answers `ChatStatus` for any signed-in user, and plugin routes default to `plugins:manage`.
- 2026-12-06 [changed] `TOOL_NAMES` gains `listSiteFiles` and `readSiteFile`, the read-only code tools. Neither needs approval. `SettingsView` gains an optional `keyError`, a safe reason shown when the key status can't be read.
- 2026-12-06 [done] Deployed to knownastheway.com through knownastheway/theway.sh#24 (Workers Builds, `main`). Signed out, the chat route answers 401 in production and on the preview. Signed-in use, the approval round trip and the viewport checks are still open (tasks 1.1, 4.3, 5.3, 7.3).
