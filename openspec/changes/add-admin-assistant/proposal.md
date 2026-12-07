# Proposal

## Why

EmDash sites have no AI help inside the admin. Editors have to switch tools to draft content, answer questions about the site, or ask for a layout change. One plugin that works on any EmDash site on Cloudflare would cover all of them.

## What Changes

- New package `emdash-assistant`. It's a native EmDash plugin plus an Astro integration, installed with `bun add github:danielbodnar/emdash-assistant`.
- An admin page with a chat built on `@assistant-ui/react` and `@assistant-ui/ai-sdk` (AI SDK v7, `useChatRuntime` with `AssistantChatTransport`).
- A streaming chat endpoint injected by the Astro integration. Plugin routes buffer their responses, so they can't stream.
- A settings page to pick the provider, model and keys. Keys go to Cloudflare Secrets Store through the API (AI Gateway BYOK) when a Cloudflare token is configured. Otherwise they go in EmDash's encrypted settings.
- Tools the model can call:
  - Read content, schema, menus and taxonomies.
  - Draft content changes, as drafts only.
  - Publish and unpublish, after the editor approves in the chat.
  - Propose site code changes as a GitHub pull request.
- Out of scope: the support intake and triage board. That's the separate `emdash-support` plugin. The assistant may call into it later through tools.

## Capabilities

### New Capabilities

- `admin-chat`: the chat page, the streaming endpoint, and who may use them.
- `provider-settings`: choosing a provider and model, and storing keys.
- `assistant-tools`: what the model can read and change, and which actions need approval.
- `code-proposals`: site code changes made as pull requests.

### Modified Capabilities

None.

## Impact

- New dependencies: `@assistant-ui/react`, `@assistant-ui/ai-sdk`, `ai@^7`, `@ai-sdk/react@^4`, provider packages, `zod`. Each is scored with `socket` before it's added.
- Host sites add the plugin and the integration to `astro.config.mjs`, and optionally a Secrets Store binding, an AI Gateway, and a GitHub token.
- React ships only in the plugin's admin entry. Public pages are unaffected.
