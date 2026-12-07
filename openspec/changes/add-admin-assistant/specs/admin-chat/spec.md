# Spec Delta

## Purpose

A chat page inside the EmDash admin, and the streaming endpoint behind it, open only to signed-in users with a sufficient role.

## ADDED Requirements

### Requirement: Chat page in the admin

The plugin SHALL add an "Assistant" page to the EmDash admin that renders an assistant-ui thread and streams replies as they arrive.

#### Scenario: Editor opens the assistant
- **WHEN** a signed-in editor opens the Assistant page
- **THEN** the chat thread renders and a message they send gets a streamed reply

#### Scenario: Provider not configured
- **WHEN** the Assistant page opens and no provider is configured
- **THEN** the page says so and links to the settings page instead of showing a broken composer

### Requirement: Streaming endpoint access

The chat endpoint SHALL refuse requests without a signed-in user (401), from a user below the configured minimum role (403), without the `X-EmDash-Request: 1` header or with a foreign `Origin` (403), and with a body over the size cap (413).

#### Scenario: Anonymous request
- **WHEN** a request without a session posts to the chat endpoint
- **THEN** it gets 401 and no model is called

#### Scenario: Cross-site request
- **WHEN** a request with a session cookie but a different `Origin` posts to the chat endpoint
- **THEN** it gets 403 and no model is called

### Requirement: Stream format

The endpoint SHALL answer with an AI SDK v7 UI message stream, so `AssistantChatTransport` can read it.

#### Scenario: Text reply
- **WHEN** the model replies with text only
- **THEN** the response is a UI message stream whose text parts concatenate to the reply

### Requirement: Error handling

The endpoint SHALL report provider failures as an error status or stream error with a short generic message, and SHALL NOT forward provider error bodies or keys.

#### Scenario: Provider rejects the key
- **WHEN** the provider returns 401 to the endpoint
- **THEN** the client sees "The model provider refused the request. Check the assistant settings." and the response contains no key material

### Requirement: Rate limit

The endpoint SHALL limit requests per user when the host provides a rate-limit binding, and answer 429 with `Retry-After` when the limit is reached.

#### Scenario: Too many requests
- **WHEN** one user exceeds the configured rate
- **THEN** the endpoint answers 429 and no model is called
