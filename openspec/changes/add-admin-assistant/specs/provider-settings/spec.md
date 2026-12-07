# Spec Delta

## Purpose

Choosing the model provider and model in the admin, and storing provider keys so they never reach the browser or the database in plain text.

## ADDED Requirements

### Requirement: Provider choice

The settings page SHALL let an administrator choose the provider (`anthropic`, `openai`, `google`, `workers-ai`, `openai-compatible`), the model, an optional AI Gateway, extra system instructions, and the minimum role allowed to chat.

#### Scenario: Switch provider
- **WHEN** an administrator changes the provider and model and saves
- **THEN** the next chat request uses the new provider and model without a redeploy

### Requirement: Key storage modes

The plugin SHALL store a provider key in Cloudflare Secrets Store through the Cloudflare API when the Worker has `CF_API_TOKEN` and `CF_ACCOUNT_ID`, and in EmDash's encrypted settings otherwise. The administrator SHALL be able to choose the mode when both are available.

#### Scenario: Secrets Store available
- **WHEN** an administrator saves a key and the Worker has a Cloudflare API token
- **THEN** the key is saved as an AI Gateway provider config, which AI Gateway keeps in Secrets Store with the `ai_gateway` scope, and is not written to D1

#### Scenario: No Cloudflare token
- **WHEN** an administrator saves a key and the Worker has no Cloudflare API token
- **THEN** the key is stored as an encrypted EmDash setting

### Requirement: Keys are write-only

The plugin SHALL never return a stored key to the browser. The settings page SHALL show only whether a key is set, where it is stored, and when it was last changed.

#### Scenario: Reload settings
- **WHEN** an administrator reloads the settings page after saving a key
- **THEN** the key field is empty and the page shows "Key set" with its storage mode

### Requirement: Settings access

Reading or changing assistant settings SHALL require the `plugins:manage` permission.

#### Scenario: Editor opens settings
- **WHEN** a user without `plugins:manage` requests the settings route
- **THEN** EmDash refuses the request
