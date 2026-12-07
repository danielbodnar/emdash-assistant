# Proposal

## Why

The assistant only knows EmDash content and the site's repo, and its replies render as plain text. Admins can't add tools, reusable instructions or shortcuts without a code change, the model can't look anything up on the web, and lists, tables and code in replies are hard to read.

## What Changes

- **MCP servers.** Admins add remote MCP servers (HTTP or SSE, https only) in the admin, with a write-only auth header, an enabled flag, a per-tool allowlist and per-tool approval. The chat connects to enabled servers per request and offers the allowed tools as `mcp__<server>__<tool>`.
- **Skills.** Admins add Agent Skills (`SKILL.md` format) by pasting or by importing a GitHub folder. The model sees each enabled skill's name and description and loads the body and reference files with tools when it needs them.
- **Presets.** Named slash commands with a prompt template and optional skill and tool hints, edited in the admin and offered in the chat composer.
- **Bundles.** A JSON manifest that installs a set of MCP servers, skills and presets, plus optional system instructions, as one unit. Bundles are enabled, disabled and uninstalled as a unit. Manifests carry no secrets.
- **Plugin tools.** The site's other EmDash plugins' MCP tools, enabled per plugin and per tool, run as the signed-in user.
- **Web search.** The provider's built-in search tool when the configured provider has one, otherwise Brave Search, Tavily or Exa with a write-only key. A `readPage` tool reads one public page through Browser Rendering or a plain fetch.
- **Settings pages.** The settings page becomes a set of sections: General (the existing provider settings), MCP servers, Skills, Presets, Bundles, Plugin tools and Web search. Admin only. Every secret is write-only.
- **Markdown.** Assistant messages render GitHub-flavoured markdown: tables, task lists, highlighted code with a copy button, math and mermaid diagrams. No raw HTML. User messages stay plain text.
- The plugin declares `network:request:unrestricted` instead of `network:request` for `api.cloudflare.com` only, since MCP servers, skill imports and web search reach hosts the admin picks.

## Capabilities

### New Capabilities

- `mcp-servers`: configuring remote MCP servers and offering their tools in the chat.
- `skills`: adding Agent Skills and loading them on demand in the chat.
- `presets`: slash-command presets in the chat composer.
- `bundles`: installing MCP servers, skills and presets as one unit from a manifest.
- `plugin-tools`: access to other EmDash plugins' MCP tools from the chat.
- `web-search`: searching the web and reading public pages from the chat.
- `markdown-rendering`: how assistant and user messages render in the chat.
- `settings-pages`: the assistant's settings sections, who may use them, and how secrets are handled there.

### Modified Capabilities

None. The `admin-chat`, `provider-settings`, `assistant-tools` and `code-proposals` requirements from `add-admin-assistant` stay as written. The General section keeps every `provider-settings` requirement.

## Impact

- Code: new modules under `src/net/`, `src/config/`, `src/mcp/`, `src/skills/`, `src/presets/`, `src/bundles/`, `src/plugin-tools/`, `src/web/`, `src/admin/{settings,markdown,mcp,skills,presets,bundles,plugin-tools,web-search}/`, and new plugin routes. The chat handler gathers tools from several sources per request and closes MCP clients when the stream ends.
- Storage: four plugin storage collections (`mcpServers`, `skills`, `presets`, `bundles`), two plugin settings (`webSearch`, `pluginTools`), and named secrets in EmDash's encrypted settings.
- Endpoint: a second injected route for the plugin tool catalog, which needs `locals.emdash`.
- Dependencies, scored with Socket: `@ai-sdk/mcp`, `@assistant-ui/react-markdown`, `remark-gfm`, `remark-math`, `rehype-katex`, `katex`, `mermaid`, `react-shiki`, `yaml`. `katex` is overridden to 0.19.1 to clear a low advisory in older versions.
- Host sites: Browser Rendering needs `CF_API_TOKEN` to also carry Browser Rendering Edit. Web search API keys are entered in the admin.
