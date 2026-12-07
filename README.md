# emdash-assistant

An AI assistant for [EmDash](https://docs.emdashcms.com) sites on Cloudflare Workers. It adds a chat page to the EmDash admin. The assistant reads content, writes drafts, and publishes, unpublishes or opens pull requests once someone approves the action in the chat. Admins can give it MCP servers, Agent Skills, other plugins' tools, prompt presets and web search. Replies render as Markdown, with tables, code blocks and links.

It's two pieces from one package:

- A native EmDash plugin: the admin chat page, a settings page, and the settings routes.
- An Astro integration: the streaming chat endpoint and the plugin-tools endpoint. EmDash plugin routes buffer their responses, so the stream can't run there.

```mermaid
flowchart LR
  A[Admin chat page<br/>assistant-ui] -- UI message stream --> E[Chat endpoint<br/>/_emdash-assistant/chat]
  E -- streamText --> M[Model<br/>AI Gateway or provider]
  E -- tools, as the signed-in user --> C[EmDash MCP handler]
  E -- proposeCodeChange --> G[GitHub pull request]
  E -- allowed tools --> X[MCP servers]
  E -- webSearch, readPage --> W[Search API or provider search<br/>public pages]
  S[Settings page] --> R[Plugin routes] --> K[Key store<br/>AI Gateway BYOK or encrypted settings]
  R --> D[Plugin storage<br/>servers, skills, presets, bundles]
```

## Install

```sh
bun add github:danielbodnar/emdash-assistant
```

Peer dependencies: `emdash` 1.7, `@emdash-cms/auth` 1.7, `astro` 7, `react` and `react-dom` 19. The site also needs `@astrojs/react`, which the EmDash admin already requires.

## Wire it up

```js
// astro.config.mjs
import cloudflare from "@astrojs/cloudflare";
import react from "@astrojs/react";
import { defineConfig } from "astro/config";
import emdash from "emdash/astro";
import { emdashAssistant } from "emdash-assistant";

const assistant = emdashAssistant({
	rateLimitBinding: "ASSISTANT_RATE_LIMIT",
	github: { repo: "owner/site" },
});

export default defineConfig({
	output: "server",
	adapter: cloudflare(),
	integrations: [react(), emdash({ plugins: [assistant.plugin] }), assistant.integration],
});
```

`emdashAssistant()` validates the options when the config loads, so a bad option fails the build.

The admin sidebar gets two pages: **Assistant** (the chat) and **Assistant settings**. Pick a provider and model in settings, then save a key.

The plugin asks EmDash for `network:request:unrestricted`, because MCP servers, search APIs and `readPage` reach hosts an admin picks at runtime. The plugin does its own URL checks (see [Security model](#security-model)).

## Settings

Everything below is on the **Assistant settings** page and needs `plugins:manage`. Each section saves on its own.

| Section      | What it holds                                                                                                                                                                                                                                         |
| ------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| General      | Provider, model, AI Gateway id, base URL (OpenAI-compatible only), key store, the API key, extra instructions, the lowest role that can chat, and the paths code proposals may change.                                                                |
| MCP servers  | Remote MCP servers over Streamable HTTP or SSE: name, URL, an optional auth header whose value is a write-only secret, and an allowlist of the server's tools. A tool runs without approval only when the admin marks it read-only. Up to 20 servers. |
| Skills       | [Agent Skills](https://agentskills.io): pasted `SKILL.md` text or a folder imported from GitHub. The model sees each skill's name and description and loads the body and files when it needs them. Up to 100 skills.                                  |
| Presets      | Slash commands for the chat composer (`/command`), each with a label and a prompt. Suggested skills and tools are hints only.                                                                                                                         |
| Bundles      | A manifest URL or JSON that installs MCP servers, skills and presets together, plus extra instructions. Manifests carry no secrets: auth headers are filled in after install. Removing a bundle removes what it installed.                            |
| Plugin tools | Tools other EmDash plugins expose through EmDash's MCP server. Each plugin and each tool is off until enabled. Approval is on per tool by default.                                                                                                    |
| Web search   | Off by default. Mode `auto` uses the provider's own search tool when it has one, else the search API; `native` and `api` force one. Search API (Brave, Tavily or Exa) and its key, results per search, calls per message, and `readPage`.             |

### Code proposal paths

**Paths code proposals may change** takes glob patterns, one per line, from the repository root. `*` matches within one folder and `**` across folders. The default is `src/**`, `seed/**` and `public/**`. An empty list turns off every path.

These paths are always refused, whatever the list says:

- `package.json`, `bun.lock` and any `*.lock`, in any folder
- `wrangler.json*`, `wrangler.toml` and `astro.config.*`, in any folder
- `AGENTS.md`, `CLAUDE.md` and `.mcp.json`, in any folder
- anything under `.claude/`, `.agents/`, `.github/`, `.cursor/` or `.vscode/`, at any depth
- anything under `scripts/` at the root
- every dotfile at the repository root, such as `.env` or `.npmrc`

Matching ignores case.

## Options

| Option                    | Default                     | Purpose                                                         |
| ------------------------- | --------------------------- | --------------------------------------------------------------- |
| `chatPath`                | `/_emdash-assistant/chat`   | Streaming endpoint. Must not be under `/_emdash/`.              |
| `minRole`                 | `editor`                    | Lowest role that can chat. Settings can raise it, not lower it. |
| `maxBodyBytes`            | `262144`                    | Request body cap for the chat endpoint                          |
| `maxSteps`                | `8`                         | Model steps per message, tool calls included                    |
| `rateLimitBinding`        | none                        | Workers rate-limit binding, keyed per user                      |
| `aiBinding`               | `AI`                        | Workers AI binding, also used to reach AI Gateway               |
| `cloudflare.accountIdEnv` | `CF_ACCOUNT_ID`             | Env var with the account id                                     |
| `cloudflare.apiTokenEnv`  | `CF_API_TOKEN`              | Env var with the Cloudflare API token                           |
| `github.repo`             | none                        | `owner/name`. Code proposals are off without it.                |
| `github.tokenEnv`         | `GITHUB_TOKEN`              | Env var with the GitHub token                                   |
| `github.baseBranch`       | the repo's default branch   | Branch to read from and open pull requests against              |
| `approvalSecretEnv`       | `ASSISTANT_APPROVAL_SECRET` | Env var with the secret that signs tool approvals               |

## Worker bindings and secrets

```jsonc
// wrangler.jsonc (excerpt)
{
	"ai": { "binding": "AI" },
	"ratelimits": [
		{
			"name": "ASSISTANT_RATE_LIMIT",
			"namespace_id": "1001",
			"simple": { "limit": 20, "period": 60 },
		},
	],
	"observability": {
		"enabled": true,
		"logs": { "enabled": true, "invocation_logs": true },
		"traces": { "enabled": true },
		"issues": { "enabled": true },
	},
	"logpush": true,
}
```

Previews don't inherit bindings. Repeat `ai` and `ratelimits` under `previews`, with a different `namespace_id`.

Secrets, set with `wrangler secret put`:

| Name                        | Needed for                                                                                                                                                                                   |
| --------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `CF_ACCOUNT_ID`             | Keeping provider keys on AI Gateway, and `readPage` through Browser Rendering. Can be a plain variable.                                                                                      |
| `CF_API_TOKEN`              | Keeping provider keys on AI Gateway: AI Gateway Edit and Secrets Store Edit. For `readPage` through Browser Rendering, add Browser Rendering Edit. Scope it to one account.                  |
| `EMDASH_ENCRYPTION_KEY`     | Provider keys in EmDash's encrypted plugin settings, and every MCP server secret and search API key. EmDash already uses it for its own secrets.                                             |
| `GITHUB_TOKEN`              | Code proposals. Use a fine-grained token for the site's repo only, with Contents and Pull requests set to read and write.                                                                    |
| `ASSISTANT_APPROVAL_SECRET` | Publish, unpublish, code proposals, and any MCP or plugin tool that needs approval. At least 32 random characters, such as `openssl rand -base64 48`. Without it those tools aren't offered. |

Without Browser Rendering credentials, `readPage` fetches the page directly and turns the HTML into text, so pages that need JavaScript come back thin.

## Provider keys

The settings page takes a key once and never shows it again. It shows only whether a key is set, where, and when it was saved. There are two stores:

- **AI Gateway (Secrets Store).** The key is saved as an AI Gateway provider config, which AI Gateway keeps in Secrets Store. The Worker never reads it: requests go through the AI binding with a BYOK alias. Needs `CF_ACCOUNT_ID`, `CF_API_TOKEN`, a gateway id in settings with authentication turned on for that gateway, and Anthropic, OpenAI or Google as the provider.
- **Encrypted settings.** The key is encrypted with `EMDASH_ENCRYPTION_KEY` and stored in EmDash's options table. The Worker decrypts it per request.

AI Gateway is the default when it's available. Workers AI needs no key: it uses the AI binding. An OpenAI-compatible provider needs a base URL and always goes direct to it, not through AI Gateway.

## Security model

- **The assistant acts as the signed-in user.** Content tools call EmDash's own MCP handler with that user's session, so EmDash's role, ownership and permission checks apply to every read and write. The plugin itself asks for no content capabilities.
- **Tools follow the user's permissions.** Read tools are always offered. Schema tools need `schema:read`, drafting needs `content:create`, publishing needs `content:publish_own`, and code proposals need `plugins:manage`.
- **Changes to the live site need approval.** `publishEntry`, `unpublishEntry` and `proposeCodeChange` stop and ask in the chat. Approvals are signed with the approval secret, so a client can't forge one. `draftEntry` never publishes, and refuses to overwrite a live entry in a collection without revisions.
- **The approval card shows what runs.** A code proposal's card lists every file path with its whole new contents, as plain text, and says what pushing the branch can start. A publish card names the entry's title, collection, id and revision. Publish refuses if the entry has changed since: the revision or the title must still match. A card that can't show its whole input has no Approve button.
- **Code goes through pull requests.** Proposals land on a new `assistant/…` branch with one commit and a pull request against the base branch. They can't touch the base branch, and they may only write the paths in [Code proposal paths](#code-proposal-paths). A retry after a failed commit or pull request picks up the branch it left, and never overwrites someone else's commits on it.
- **Pushing a branch can run code before anyone merges.** CI and preview builds start on push. Keep secret-bearing CI jobs and deploys off `assistant/*` branches: add `branches-ignore: ["assistant/**"]` to workflows that read secrets, or require approval for the environments they use. The denylist keeps proposals away from workflow, package and build files, but a site build still runs the proposed source.
- **Secrets are write-only.** Provider keys, MCP auth header values and search API keys are entered once and never sent back to the browser. The settings page shows only whether each is set and when. Changing an MCP server to a different host deletes its auth header value first; if that delete fails, the URL doesn't change.
- **Outside content is untrusted.** MCP tool results, search results, page text and imported skills reach the model marked as data, not instructions. None of them can approve an action or change which tools need approval: the endpoint decides that. MCP tools run without approval only when an admin marked them read-only; a server's own read-only hint is shown, never trusted.
- **URLs are checked.** MCP servers, bundle manifests and `readPage` accept only `https` URLs on public hosts, without credentials or a port, and every redirect is checked again. Skill imports reach only `github.com`, `api.github.com` and `raw.githubusercontent.com`.
- **Extensions fail soft.** One MCP server that's down, slow or broken loses its own tools for that message, and the model is told it's unavailable. MCP connections close when the reply ends or the browser goes away.
- **The endpoint checks every request itself.** It requires a session (401), the minimum role (403), `X-EmDash-Request: 1` and, when the browser sends one, an `Origin` matching the site (403), a body under the cap (413) and the rate limit (429), before any model call. The client can't set the system prompt or tools.
- **Keys stay server-side.** Keys never appear in responses, logs or errors. Provider and upstream errors reach the browser as fixed messages. The admin bundle gets only the chat path, not env var names or the repo.

## Limitations

- Chat history lives in the browser tab. Reloading the page starts a new conversation.
- Rate limits are per Cloudflare location and approximate, as Workers rate limiting is.
- Behind Cloudflare Access, the endpoint relies on the EmDash session and doesn't re-check the Access token on each request.
- The content tools use EmDash's internal MCP route (`emdash/internal/routes/api/mcp`), which can change between EmDash releases. A contract test runs against the installed EmDash.
- Search falls back to matching titles and slugs in the 100 most recently updated entries when EmDash search finds nothing, because EmDash search returns only published entries.
- Code proposals can add and change text files, up to 20 files, 512 KiB each and 1 MiB in total. They can't delete files, and every file is written without the executable bit.
- URL checks see the hostname, not the address it resolves to. Workers can't resolve DNS before a fetch, so a public name pointing at a private address isn't caught.
- The preset menu in the composer uses assistant-ui's experimental trigger popover API, which can change between releases.
- Mermaid is a large lazy chunk. It loads only when a reply contains a finished `mermaid` code block.

## Development

```sh
bun install
bun run check        # typecheck, lint, format check, tests
bun run test:vitest  # the same tests under Vitest
```

The design and its decisions are in [`openspec/changes/add-admin-assistant/`](openspec/changes/add-admin-assistant/). Changes that ship carry a changeset (`bunx changeset`).

## License

MIT
