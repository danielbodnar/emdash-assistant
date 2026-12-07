## 1. Client

- [ ] 1.1 Re-read the Managed Agents docs and note any change from design.md
- [ ] 1.2 `src/managed-agents/schema.ts`: zod for agents, environments, sessions, events, deltas
- [ ] 1.3 `src/managed-agents/client.ts`: fetch client with headers, errors mapped to safe messages, tests with recorded fixtures
- [ ] 1.4 SSE reader for the events stream, with reconnect from history

## 2. Sync

- [ ] 2.1 Build the agent definition from settings (model, prompt, skills, MCP servers, toolset policies)
- [ ] 2.2 Create or update the agent and pin the version; store id and version
- [ ] 2.3 Create the vault and sync MCP credentials into it
- [ ] 2.4 Create the environment with limited networking

## 3. Sessions

- [ ] 3.1 Event adapter to the AI SDK UI message stream, with tests per event type
- [ ] 3.2 Custom tools for site content and `openPullRequest`, executed in the Worker as the user
- [ ] 3.3 Approval cards for tool confirmations
- [ ] 3.4 `ManagedSessionDO` for long sessions and reattach; short-only fallback without it
- [ ] 3.5 Interrupt, budget, retention cron

## 4. Admin and chat

- [ ] 4.1 Managed agents settings page
- [ ] 4.2 Sessions list with status, cost and stop
- [ ] 4.3 Mode switch and `delegateToManagedAgent` tool in the chat

## 5. Ship

- [ ] 5.1 README, changeset
- [ ] 5.2 Preview test with a real key and a throwaway repo
- [ ] 5.3 Durable Object binding and migration in the site's wrangler.jsonc
