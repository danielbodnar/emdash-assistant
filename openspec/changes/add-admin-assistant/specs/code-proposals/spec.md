# Spec Delta

## Purpose

Changes to the site's code (layout, styles, components) proposed by the assistant as pull requests that people review, never applied to the live site directly.

## ADDED Requirements

### Requirement: Pull request per proposal

When a site has a GitHub repository and token configured, the assistant SHALL be able to read files from the default branch, and after approval create a branch, commit its changes, and open a pull request. It SHALL return the pull request link.

#### Scenario: Restyle a component
- **WHEN** an administrator asks to change the footer layout and approves the proposal
- **THEN** a branch and pull request exist on the site's repository, the default branch is unchanged, and the reply links to the pull request

### Requirement: Not configured

When no repository or token is configured, the code tools SHALL be absent from the model's tool list.

#### Scenario: No GitHub token
- **WHEN** the Worker has no `GITHUB_TOKEN`
- **THEN** the model isn't offered `proposeCodeChange`, and a request for a code change gets an answer that code changes aren't set up

### Requirement: Role

Proposing code changes SHALL require the `plugins:manage` permission.

#### Scenario: Editor asks for a code change
- **WHEN** a user without `plugins:manage` asks for a layout change
- **THEN** the code tools aren't offered for that user's chat
