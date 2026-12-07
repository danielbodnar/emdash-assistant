# Tasks

## 1. Spikes (answer the design's open questions first)

- [ ] 1.1 Check whether `locals.user` is set on an injected route outside `/_emdash/`. Use a throwaway route in a local EmDash site. (Answered from the 1.7.0 source in design.md Log; still to run against a live site.)
- [x] 1.2 Find the server-side API that changes content as the signed-in user (`locals.emdash` handlers, or plugin `ctx.content`). Record the answer in design.md.
- [x] 1.3 Check whether the Cloudflare API can attach a Secrets Store secret to an AI Gateway as a BYOK key.
- [x] 1.4 Confirm a native plugin's `admin.entry` can bundle `@assistant-ui/react` against the admin's React 19. (Builds inside the theway.sh Vite build, where the chat page is a lazy chunk of the admin registry. Rendering is task 4.3.)

## 2. Package scaffold

- [x] 2.1 `package.json` (Bun, ESM, strict TypeScript), `bunfig.toml` with the Socket scanner, oxlint, oxfmt, `bun test` plus Vitest.
- [x] 2.2 Score every dependency with `socket package shallow` at the exact version, flag anything under 90, run `bun audit` and `npm audit`.
- [x] 2.3 `emdashAssistant(options)` returning the plugin descriptor and the Astro integration.
- [x] 2.4 Changesets, README with install and configuration, CI (lint, typecheck, test). (CI passes actionlint and zizmor; it hasn't run on GitHub yet.)

## 3. Provider settings

- [x] 3.1 Pure settings schema (Zod) and settings → model mapping, with tests.
- [x] 3.2 Secrets Store client (create/rotate secret, ~~`ai-gateway` scope~~ AI Gateway `provider_configs`, `ai_gateway` scope; see design.md Log), with recorded-response tests. (Responses follow the Cloudflare API spec; not yet run against a live gateway.)
- [x] 3.3 Encrypted-settings fallback.
- [ ] 3.4 Settings routes (`plugins:manage`) and the settings page. (Routes and the page's form logic are tested; the page hasn't been rendered in an EmDash admin.)

## 4. Chat

- [x] 4.1 Endpoint: auth, role, CSRF, size cap, rate limit, with tests for each refusal.
- [x] 4.2 `streamText` with the configured model, UI message stream response, generic errors.
- [ ] 4.3 Admin chat page: `useChatRuntime` + `AssistantChatTransport`, the thread UI, lazy loaded, using the admin's theme tokens in light and dark. (Built and type-checked; not rendered or checked in light and dark.)
- [x] 4.4 "Not configured" state.

## 5. Tools

- [x] 5.1 Read tools.
- [x] 5.2 `draftEntry`, acting as the signed-in user.
- [ ] 5.3 `publishEntry` / `unpublishEntry` with tool approval and the approval UI. (The endpoint emits the approval request and doesn't run the tool; the approve round trip and the UI are untested.)
- [ ] 5.4 Tests: a contributor can't publish, a denied approval has no effect. (The contributor case passes against EmDash's real MCP handler; the denied-approval case has no test yet.)

## 6. Code proposals

- [x] 6.1 GitHub client: read tree, branch, commit, PR, with recorded-response tests.
- [x] 6.2 `proposeCodeChange` with approval, offered only with `plugins:manage` and a configured repo.

## 7. Install on theway.sh

- [x] 7.1 Add the package, the plugin and the integration in `knownastheway/theway.sh`. (knownastheway/theway.sh#24, updated in #25.)
- [ ] 7.2 Secrets and bindings: `CF_API_TOKEN`, `CF_ACCOUNT_ID`, AI Gateway, rate limit, `GITHUB_TOKEN`, approval secret, in production and in `previews`. (Done: the `AI` binding and `ASSISTANT_RATE_LIMIT` in production and previews, and `ASSISTANT_APPROVAL_SECRET` in production. Open: `CF_API_TOKEN` and `CF_ACCOUNT_ID`, so keys are kept in encrypted settings; `GITHUB_TOKEN`, so code proposals are off.)
- [ ] 7.3 Check the page at 390, 1440 and 3840 wide, in light and dark, on a preview.
