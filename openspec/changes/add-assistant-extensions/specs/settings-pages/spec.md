# Spec Delta

## Purpose

The assistant's settings inside the EmDash admin: how the sections are organised, who can use them, and how secrets behave everywhere in them.

## ADDED Requirements

### Requirement: Sections

The Assistant settings page SHALL have sections for General (provider settings), MCP servers, Skills, Presets, Bundles, Plugin tools and Web search, reachable from a navigation list on the page. The selected section SHALL be reflected in the URL, so reloading or sharing the link opens the same section, and the browser's back button SHALL return to the previous section.

#### Scenario: Open a section by link
- **WHEN** an admin opens the settings page with `#web-search` in the URL
- **THEN** the Web search section is shown and marked current in the navigation

#### Scenario: Back button
- **WHEN** an admin moves from General to Skills and presses Back
- **THEN** General is shown again

### Requirement: Admin only

Every settings section and route SHALL require the `plugins:manage` permission. A user without it SHALL see a message saying they can't change assistant settings, and no settings data.

#### Scenario: Editor opens settings
- **WHEN** an editor opens the Assistant settings page
- **THEN** the page says they don't have permission and makes no settings requests that return data

### Requirement: Write-only secrets

Every secret field (provider key, MCP auth header, search API key) SHALL start empty, SHALL be sent only when the admin saves it, SHALL be cleared after saving, and SHALL show only "Key set" or "No key set", where it is stored, and when it was saved. No settings response SHALL contain a secret value.

#### Scenario: Save then reload
- **WHEN** an admin saves an MCP auth header and reloads
- **THEN** the field is empty and shows "Key set" with the time

#### Scenario: Replace a secret
- **WHEN** an admin types a new value into a set secret field and saves
- **THEN** the old value is replaced and the status shows the new time

### Requirement: Accessible forms

Every control SHALL have a visible label. Errors SHALL be tied to their field and announced. Saving, testing and installing SHALL show progress and a result in a live region. Every action SHALL work with the keyboard alone, and focus SHALL stay visible.

#### Scenario: Invalid field
- **WHEN** an admin saves a form with an invalid URL
- **THEN** the URL field shows the error, the field is marked invalid, and focus moves to it

### Requirement: Layout and themes

The settings sections SHALL use the admin's colour tokens, read correctly in light and dark mode, and use a fluid layout: grid and flex with relative units, no fixed page width and no pixel breakpoints. Lists SHALL use more columns on wide screens instead of wider margins.

#### Scenario: Wide screen
- **WHEN** the page is 3840 pixels wide
- **THEN** list items fill the width in several columns and no content sits in a fixed-width centred column
