# emdash-assistant

AI assistant for EmDash sites on Cloudflare: a native EmDash plugin with an admin chat built on assistant-ui and the AI SDK, plus an Astro integration that serves the streaming endpoint.

Plan through OpenSpec: changes live in `openspec/changes/`, and finished ones are archived.

## Rules

- Bun for everything (`bun`, `bunx`). ESM, strict TypeScript.
- React only in the admin entry (`src/admin/`). Nothing here renders on public pages.
- Pure mapping and validation code has tests beside it. I/O stays at the edges.
- Score a dependency with `socket package shallow npm pkg:npm/<name>@<version> --markdown` before adding it. Flag any score under 90.
- No keys in code, settings responses or logs. Provider keys live in Secrets Store or encrypted settings.
- Every model action that changes the live site needs approval in the chat.

## Changes

- deployed 2026-12-06 — `openspec/changes/add-admin-assistant` — admin chat, provider settings with Secrets Store or encrypted keys, content tools with approval, code changes as pull requests. Live on knownastheway.com. Open: signed-in check, approval round trip, viewport checks, `CF_API_TOKEN` and `GITHUB_TOKEN`.
- deployed 2026-12-07 — `openspec/changes/add-assistant-extensions` — MCP servers, skills, presets, bundles, plugin tools and web search configured in the admin, and markdown in chat replies. Live on knownastheway.com. Open: browser checks (tasks 2.4, 3.2, 5.3, 9.5) and tries against real MCP, search and GitHub services.
- proposed 2026-12-06 — `openspec/changes/add-managed-agents` — run chat tasks as Claude Managed Agent sessions, with events in the chat, approvals, custom tools that act as the user, a budget per session. Build after the extensions' browser checks.
