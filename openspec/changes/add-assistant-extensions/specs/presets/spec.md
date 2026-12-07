# Spec Delta

## Purpose

Named slash commands that fill the chat composer with a prepared prompt.

## ADDED Requirements

### Requirement: Preset definition

An admin SHALL be able to add, edit, enable, disable and delete presets. Each preset SHALL have a command (lowercase letters, digits and dashes, unique, without the leading slash), a label, an optional description, a prompt template, and optional lists of skill names and tool names to suggest.

#### Scenario: Add a preset
- **WHEN** an admin saves command `draft-newsletter` with a prompt and the skill `newsletter-voice`
- **THEN** the preset is listed and offered as `/draft-newsletter` in the chat

#### Scenario: Duplicate command
- **WHEN** an admin saves a preset whose command another preset already uses
- **THEN** the save fails with a message and the existing preset is unchanged

### Requirement: Offered in the composer

The chat composer SHALL offer enabled presets when the person types `/` at the start of the message. The menu SHALL filter as they type, work with the keyboard alone, and be announced to screen readers. Choosing a preset SHALL put its prompt in the composer for the person to edit and send; it SHALL NOT send on its own.

#### Scenario: Choose a preset
- **WHEN** an editor types `/dra`, moves to `/draft-newsletter` with the arrow keys and presses Enter
- **THEN** the composer holds the preset's prompt and nothing has been sent

#### Scenario: Escape closes the menu
- **WHEN** the menu is open and the person presses Escape
- **THEN** the menu closes and the typed text stays

### Requirement: Hints in the prompt

When a preset names skills or tools, the composer text SHALL end with a line naming them, so the model can load the skills and prefer the tools. Hints SHALL NOT grant access: a named tool the person can't use stays unavailable.

#### Scenario: Skill hint
- **WHEN** a person chooses a preset that names skill `newsletter-voice`
- **THEN** the composer text ends with a line asking the assistant to use the skill `newsletter-voice`

### Requirement: Who sees presets

Anyone who may chat SHALL see enabled presets in the composer. Only users with `plugins:manage` SHALL be able to read or change preset settings.

#### Scenario: Editor sees presets
- **WHEN** an editor opens the Assistant page
- **THEN** the composer offers the enabled presets, and the presets settings routes refuse that editor
