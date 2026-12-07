# Spec Delta

## Purpose

Access from the chat to the MCP tools that the site's other EmDash plugins expose.

## ADDED Requirements

### Requirement: Catalog

The plugin tools section SHALL list the plugin MCP tools EmDash currently exposes (tools an admin has enabled for MCP in EmDash's own plugin settings), grouped by plugin, with each tool's name, description and whether EmDash marks it destructive. The assistant's own plugin SHALL NOT be listed. EmDash's core content tools SHALL NOT be listed.

#### Scenario: Plugin with tools
- **WHEN** an admin opens Plugin tools on a site where the `forms` plugin exposes `forms__list_submissions`
- **THEN** the section lists `forms` with `list_submissions`

#### Scenario: Plugin MCP turned off in EmDash
- **WHEN** a plugin's MCP tools are turned off in EmDash's plugin settings
- **THEN** the plugin isn't listed and its tools aren't offered in the chat, whatever the assistant settings say

### Requirement: Access off by default

No plugin's tools SHALL be offered until an admin enables that plugin in the assistant settings. Within an enabled plugin, an admin SHALL be able to turn each tool off. A tool that appears later in an enabled plugin SHALL NOT be offered until an admin turns it on.

#### Scenario: Enable one plugin
- **WHEN** an admin enables `forms` and leaves every other plugin off
- **THEN** the chat offers the enabled `forms` tools and no other plugin's tools

### Requirement: Runs as the signed-in user

Plugin tool calls SHALL go through EmDash's MCP handler with the signed-in user's session, so EmDash's permission checks for each tool apply.

#### Scenario: Missing permission
- **WHEN** an editor's chat calls a plugin tool that requires `plugins:manage`
- **THEN** the tool fails with a permission error and the plugin's route doesn't run

### Requirement: Approval by default

Every plugin tool SHALL need approval in the chat unless an admin turned approval off for that tool. EmDash's destructive flag SHALL be shown next to the switch. Without the approval secret on the Worker, plugin tools that need approval SHALL NOT be offered.

#### Scenario: Default
- **WHEN** an admin enables a plugin and changes nothing else
- **THEN** each of its tools needs approval in the chat

#### Scenario: Approval turned off
- **WHEN** an admin turns approval off for `forms__list_submissions`
- **THEN** the model can call it without asking, and the other `forms` tools still need approval

### Requirement: Admin only

Reading the catalog and changing plugin tool access SHALL require the `plugins:manage` permission.

#### Scenario: Editor reads the catalog
- **WHEN** a user without `plugins:manage` requests the catalog
- **THEN** the request gets 403 and no tool list
