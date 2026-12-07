## ADDED Requirements

### Requirement: Managed agent mode

The chat SHALL let a user at or above the chat's minimum role run a message as a Claude Managed Agent session when an admin has enabled Managed agents and saved an Anthropic key.

#### Scenario: Mode offered

- **WHEN** Managed agents are enabled and a key is set
- **THEN** the composer offers a Managed agent mode

#### Scenario: Mode hidden

- **WHEN** Managed agents are disabled or no key is set
- **THEN** the mode isn't offered and `delegateToManagedAgent` isn't given to the model

#### Scenario: Model hands off

- **WHEN** the model calls `delegateToManagedAgent`
- **THEN** the call waits for the user's approval before a session is created

### Requirement: Events render in the chat

The Worker SHALL map session events onto the chat's UI message stream.

#### Scenario: Streaming text

- **WHEN** the stream sends `event_delta` text for an `agent.message`
- **THEN** the chat shows the text as it arrives, and the buffered `agent.message` text is final

#### Scenario: Tool activity

- **WHEN** the session emits `agent.tool_use` or `agent.mcp_tool_use` and the matching result
- **THEN** the chat shows the tool call and its result

#### Scenario: Error

- **WHEN** the session emits `session.error`
- **THEN** the chat shows a safe message without credentials or raw upstream bodies

### Requirement: Approvals

Tool calls that need confirmation SHALL wait for the user in the chat.

#### Scenario: Confirmation requested

- **WHEN** the session goes idle with `requires_action` for a tool confirmation
- **THEN** the chat shows an approval card naming the tool and its input, and the answer is sent as `user.tool_confirmation`

#### Scenario: Default policies

- **WHEN** an agent definition is synced
- **THEN** `bash`, `write` and `edit` are `always_ask`, and MCP toolsets are `always_ask` unless the admin marked the tool safe

### Requirement: Site actions run as the user

Site content actions SHALL run in the Worker as the signed-in user, through custom tools.

#### Scenario: Custom tool call

- **WHEN** the session emits `agent.custom_tool_use` for a content tool
- **THEN** the Worker runs it through EmDash with the user's role and replies with `user.custom_tool_result`

#### Scenario: Publish

- **WHEN** the custom tool is a publish
- **THEN** it waits for approval in the chat like any publish

### Requirement: Repository access

The site repository SHALL mount only when code proposals are configured, and pull requests SHALL follow the path rules.

#### Scenario: Not configured

- **WHEN** no GitHub token is configured
- **THEN** no repository resource is added

#### Scenario: Pull request outside the allowlist

- **WHEN** `openPullRequest` is called for a branch whose diff touches a denied path or a path outside the allowlist
- **THEN** the Worker refuses and tells the agent which paths are blocked

#### Scenario: Branch prefix

- **WHEN** `openPullRequest` is called for a branch not starting with `assistant/`
- **THEN** the Worker refuses

### Requirement: Secrets

API keys, MCP credentials and the GitHub token SHALL never reach the browser or the agent definition.

#### Scenario: MCP credentials

- **WHEN** MCP servers are synced
- **THEN** their credentials are stored in an Anthropic vault and passed by `vault_ids`, not on the agent

#### Scenario: Settings read

- **WHEN** an admin opens the Managed agents page
- **THEN** secret fields show only whether a value is set

### Requirement: Cost and lifetime

Every session SHALL have a budget, and admins SHALL be able to stop it.

#### Scenario: Budget

- **WHEN** a session is created
- **THEN** it carries `budget.max_list_cost` from settings, default 200 cents

#### Scenario: Budget reached

- **WHEN** the session stops with `budget_reached`
- **THEN** the chat says the budget ran out

#### Scenario: Stop

- **WHEN** an admin presses Stop on a running session
- **THEN** the Worker sends `user.interrupt` and the record shows it stopped

#### Scenario: Retention

- **WHEN** a session is older than the retention period
- **THEN** a scheduled job archives and deletes it on Anthropic
