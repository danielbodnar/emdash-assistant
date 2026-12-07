# Spec Delta

## Purpose

Remote MCP servers that an admin configures in the assistant settings, and how their tools reach the chat.

## ADDED Requirements

### Requirement: Server configuration

An admin SHALL be able to add, edit, enable, disable and delete MCP servers. Each server SHALL have a name (lowercase letters, digits and dashes, unique), a URL, a transport (`http` or `sse`), an enabled flag, an optional auth header name, and a per-tool setting. The URL SHALL use `https`, SHALL NOT carry a username or password, and SHALL NOT name an IP address, `localhost`, or a `.localhost`, `.local` or `.internal` host.

#### Scenario: Add a server
- **WHEN** an admin saves a server named `docs` with URL `https://mcp.example.com/mcp` and transport `http`
- **THEN** the server is listed in the MCP servers section, disabled tools aren't offered, and its auth status shows "No key set"

#### Scenario: Refuse an unsafe URL
- **WHEN** an admin saves a server with URL `http://mcp.example.com`, `https://127.0.0.1/mcp`, `https://[::1]/mcp`, `https://localhost/mcp` or `https://user:pass@mcp.example.com`
- **THEN** the save fails with a message about the URL and nothing is stored

#### Scenario: Refuse stdio
- **WHEN** a request to save a server names any transport other than `http` or `sse`
- **THEN** the save fails and nothing is stored

### Requirement: Auth header is write-only

The auth header value SHALL be stored as an encrypted secret and SHALL never be returned to the browser, written to logs, or included in errors. The settings SHALL show only whether it is set and when it was saved.

#### Scenario: Reload after saving the header
- **WHEN** an admin saves an auth header value and reloads the MCP servers section
- **THEN** the field is empty, the section shows "Key set" with the save time, and no response body contains the value

#### Scenario: Server error quotes the header
- **WHEN** an MCP server answers a connection test with an error whose text contains the auth header value
- **THEN** the admin sees a fixed message and the value appears in no response or log

### Requirement: Test connection

An admin SHALL be able to test a saved server. The test SHALL connect with the stored auth header, list the server's tools, and return each tool's name, description and read-only hint, within a time limit.

#### Scenario: Test lists tools
- **WHEN** an admin tests a reachable server
- **THEN** the section lists the server's tools with a checkbox to allow each and a checkbox to mark each read-only

#### Scenario: Server unreachable
- **WHEN** the server doesn't answer within the time limit or refuses the connection
- **THEN** the test reports that the server couldn't be reached, and nothing about the server changes

### Requirement: Tools offered in the chat

For each enabled server, the chat SHALL offer only the tools the admin allowed, named `mcp__<server>__<tool>` with characters outside `A-Z a-z 0-9 _ -` replaced and the name kept within the providers' length limit. A tool the server adds later SHALL NOT be offered until an admin allows it. Allowed tool names that collide SHALL be dropped, not merged.

#### Scenario: Only allowed tools
- **WHEN** server `docs` exposes `search` and `delete_page` and the admin allowed only `search`
- **THEN** the model is offered `mcp__docs__search` and not `mcp__docs__delete_page`

#### Scenario: Disabled server
- **WHEN** a server is disabled
- **THEN** the chat doesn't connect to it and offers none of its tools

#### Scenario: Server down during a chat
- **WHEN** an enabled server can't be reached when a chat request starts
- **THEN** the reply still streams without that server's tools, and the model is told the server is unavailable

### Requirement: Approval by default

Every MCP tool SHALL need approval in the chat unless the admin marked it read-only. Without the approval secret on the Worker, MCP tools that need approval SHALL NOT be offered.

#### Scenario: Unmarked tool
- **WHEN** the model calls an allowed MCP tool the admin didn't mark read-only
- **THEN** the call waits for the person in the chat to approve it, and a denied call isn't sent to the server

#### Scenario: Server claims read-only
- **WHEN** a server's tool list marks a tool `readOnlyHint: true` and the admin hasn't marked it read-only
- **THEN** the tool still needs approval

### Requirement: Bounded calls

Each MCP tool call SHALL time out, and its result SHALL be cut to a size limit before it reaches the model. MCP clients opened for a chat request SHALL be closed when the response stream ends, fails or is cancelled. Redirects from an MCP server SHALL be refused.

#### Scenario: Large result
- **WHEN** an MCP tool returns more text than the limit
- **THEN** the model gets the text up to the limit and a note that it was cut

#### Scenario: Stream cancelled
- **WHEN** the person stops a reply while MCP clients are open
- **THEN** every client opened for that request is closed

### Requirement: Admin only

Reading and changing MCP server settings, and testing a server, SHALL require the `plugins:manage` permission.

#### Scenario: Editor calls the route
- **WHEN** a user without `plugins:manage` requests any MCP server route
- **THEN** EmDash refuses the request and nothing is read or changed
