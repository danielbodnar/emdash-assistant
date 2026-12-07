# Spec Delta

## Purpose

Bundles: a manifest that installs MCP servers, skills, presets and extra instructions as one unit, in the spirit of Claude Code plugins.

## ADDED Requirements

### Requirement: Manifest format

A bundle manifest SHALL be a JSON object with `name` (lowercase letters, digits and dashes), `version`, optional `description`, optional `systemPrompt`, and optional arrays `mcpServers`, `skills` and `presets`, each entry in the same shape the matching settings section accepts. Skills SHALL be inline (`SKILL.md` text plus files) or a GitHub URL that the skills import accepts. Unknown keys SHALL be rejected. The manifest SHALL be validated before anything is installed.

#### Scenario: Valid manifest
- **WHEN** an admin pastes a manifest with one MCP server, two skills and one preset
- **THEN** the admin sees what will be installed before confirming

#### Scenario: Invalid entry
- **WHEN** one preset in the manifest has a command with spaces
- **THEN** the install is refused with a message naming that entry, and nothing is installed

### Requirement: No secrets in manifests

A manifest SHALL NOT carry secrets. Keys such as `headers`, `authorization`, `token`, `apiKey`, `secret` and `password`, and URLs with a username or password, SHALL be rejected. MCP servers that need an auth header SHALL say so with a flag, and the admin SHALL enter the value in the MCP servers section after install.

#### Scenario: Manifest with a token
- **WHEN** a manifest's MCP server entry includes `"headers": { "Authorization": "Bearer abc" }`
- **THEN** the install is refused, nothing is stored, and the refusal doesn't echo the value

#### Scenario: Server needs a key
- **WHEN** a bundle with an MCP server marked as needing an auth header is installed
- **THEN** the server is installed disabled, and the bundle shows that a key is missing

### Requirement: Install from a URL or pasted JSON

An admin SHALL be able to install a bundle from pasted JSON or from an `https` URL. Fetching SHALL refuse unsafe URLs as the MCP server URL rules do, refuse redirects to unsafe URLs, and stop at a size and time limit.

#### Scenario: Install from URL
- **WHEN** an admin installs from `https://example.com/bundles/newsletter.json`
- **THEN** the manifest is fetched, validated and shown for confirmation

#### Scenario: Oversized manifest
- **WHEN** the URL returns more than the size limit
- **THEN** the install fails with a message giving the limit

### Requirement: Installed as a unit

Installing SHALL create every component tagged with the bundle, or none of them. A name that clashes with a component outside the bundle SHALL refuse the install. Reinstalling a bundle with the same name SHALL replace its components and keep secrets already entered for servers with the same name.

#### Scenario: Name clash
- **WHEN** a bundle contains skill `newsletter-voice` and a skill with that name already exists outside the bundle
- **THEN** the install is refused and nothing changes

#### Scenario: Upgrade
- **WHEN** an admin installs version 1.1 of an installed bundle
- **THEN** the bundle's components match 1.1 and the MCP server keys entered for 1.0 still apply

### Requirement: Enable, disable and uninstall as a unit

Disabling a bundle SHALL remove all its components and its system prompt from the chat without deleting them. Enabling SHALL bring back those components the admin left enabled. Uninstalling SHALL delete the bundle, its components and their secrets.

#### Scenario: Disable a bundle
- **WHEN** an admin disables a bundle
- **THEN** the next chat request offers none of its tools, skills or presets, and its system prompt isn't sent

#### Scenario: Uninstall a bundle
- **WHEN** an admin uninstalls a bundle
- **THEN** its servers, skills and presets are gone from the settings, and their stored secrets are deleted

### Requirement: Admin only

Reading, installing and changing bundles SHALL require the `plugins:manage` permission.

#### Scenario: Editor calls the route
- **WHEN** a user without `plugins:manage` requests any bundles route
- **THEN** EmDash refuses the request
