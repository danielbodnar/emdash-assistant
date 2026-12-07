# Tasks

## 1. Contract and dependencies

- [x] 1.1 Score and add `@ai-sdk/mcp`, `@assistant-ui/react-markdown`, `remark-gfm`, `remark-math`, `rehype-katex`, `katex`, `mermaid`, `react-shiki`, `yaml`; override `katex` to 0.19.1. Verify: `.tmp/deps/scores.md` has every score, `bun audit --registry https://registry.npmjs.org` reports nothing.
- [x] 1.2 Extend `src/types.ts` with the shared types and ports (config records, `ConfigStore`, `SecretPort`, `ExtensionContext`, `ToolContribution`, `ExtensionRoutes`, route names, limits) and add stub modules for every builder. Verify: `bun run check` passes.
- [x] 1.3 Implement `src/net/url-policy.ts` (`checkPublicUrl`) and `src/net/safe-fetch.ts` (`safeFetch`) with tests, and the in-memory fakes in `src/config/test-fixtures.ts`, since every feature depends on them. Verify: `bun test src/net` passes.

## 2. Settings shell and storage (settings-shell)

- [x] 2.1 `createConfigStore` over storage collections and settings, with zod-checked reads and limits. Verify: `src/config/store.test.ts` covers invalid rows skipped, limits, unique name clash.
- [x] 2.2 `createSecretPort` over encrypted settings. Verify: `src/secrets/named.test.ts` shows the value is encrypted at rest, status never carries the value, delete clears both settings.
- [x] 2.3 `extensionRoutes` adapter with `plugins:manage` and error mapping. Verify: `src/settings/extension-routes.test.ts` covers 403 without the permission and PortError → status.
- [ ] 2.4 Settings shell page with hash navigation, shared form parts and `SecretField`. Verify: `src/admin/settings/sections.test.ts` covers hash → section and unknown hash → General; render checked at 390, 1440 and 3840 wide in light and dark.

## 3. Markdown (markdown)

- [x] 3.1 URL policy for links and images, fence and math detection. Verify: `src/admin/markdown/*.test.ts` cover `javascript:`, `data:`, http images, external links, unclosed fences.
- [ ] 3.2 `MarkdownText` with GFM, lazy code highlighting with copy, lazy math, lazy mermaid, wired as the assistant message text renderer. Verify: typecheck, tests, and a manual check of the scenarios in `specs/markdown-rendering` in light and dark.

## 4. MCP servers (mcp)

- [x] 4.1 Names, tool policy, result capping. Verify: unit tests for namespacing, allowlist, approval defaults, collisions, truncation.
- [x] 4.2 MCP client port with timeouts, headers, `redirect: "error"`, and `mcpToolSource` that closes clients. Verify: tests with a fake transport cover unreachable servers, close on finish and on abort.
- [x] 4.3 MCP routes (list, upsert, delete, secret, test) and the MCP servers section. Verify: route tests show no secret in any response and URL refusals.

## 5. Skills and presets (skills-presets)

- [x] 5.1 Front matter parser and GitHub import with limits. Verify: tests cover the spec's valid, missing-field, YAML-tag, size and host scenarios with recorded responses.
- [x] 5.2 `skillToolSource` (`loadSkill`, `readSkillFile`, prompt list). Verify: tests cover disabled skills, path traversal, no skills.
- [ ] 5.3 Preset expansion, menu filtering, routes, the skills and presets sections, and the composer menu component. Verify: tests for `expandPreset`, `presetMatches`, route validation; keyboard check of the menu.

## 6. Bundles (bundles)

- [x] 6.1 Manifest validation with secret refusal, and URL fetch with caps. Verify: tests for unknown keys, secret keys, userinfo URLs, oversize.
- [x] 6.2 Install plan, apply, toggle, uninstall with secret cleanup, and `bundleInstructionSource`. Verify: tests for clash, upgrade keeping secrets, rollback on failure, disabled bundle hides components.
- [x] 6.3 Bundles routes and section with a preview before install. Verify: route tests.

## 7. Plugin tools (plugin-tools)

- [x] 7.1 `createPluginToolsPort` over `locals.emdash` and the in-process MCP handler. Verify: a contract test against the installed EmDash, like `mcp-port.test.ts`.
- [x] 7.2 Access policy and `pluginToolSource`. Verify: tests for default off, new tools off, approval default on, own plugin and core tools excluded.
- [x] 7.3 Catalog endpoint handler, access route and section. Verify: handler test for 403 without `plugins:manage`.

## 8. Web search (web-search)

- [x] 8.1 `safeFetch`, HTML to text, `readPage` with Browser Rendering and fallback. Verify: tests for private addresses, redirect to private, 403 fallback, size cap.
- [x] 8.2 Native tool selection and Brave, Tavily and Exa backends; `webSearchToolSource` with the call cap. Verify: recorded-response tests, cap test, no key in errors.
- [x] 8.3 Web search routes and section. Verify: route tests show the key is never returned.

## 9. Integration (integrator)

- [x] 9.1 Declare storage collections and `network:request:unrestricted` in `src/manifest.ts`, `src/plugin.ts`, `src/index.ts`; register every `ExtensionRoutes`. Verify: `src/plugin.test.ts` lists every route with `plugins:manage`.
- [x] 9.2 Chat handler: build `ExtensionContext`, gather contributions with a time budget, merge, approval union, close on finish, error and abort; prompt additions. Verify: handler tests for a failing source, approval without the secret, close on abort.
- [x] 9.3 Inject the plugin tool catalog endpoint and add `pluginToolsPath` to `ClientOptions`; `ChatStatus.presets` and the composer menu in the chat page. Verify: integration and api tests.
- [x] 9.4 README (settings sections, web search, Browser Rendering token permission, security model) and a changeset. Verify: `bun run check`.
- [ ] 9.5 Install on theway.sh preview and check every spec scenario that needs a browser, at 390, 1440 and 3840 wide in light and dark.
