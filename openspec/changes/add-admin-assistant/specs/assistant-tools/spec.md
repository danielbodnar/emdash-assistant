# Spec Delta

## Purpose

What the model may read and change on the site, and which of those actions a person has to approve first.

## ADDED Requirements

### Requirement: Read tools

The assistant SHALL be able to list collections and their schema, search entries, read an entry, and list menus and taxonomy terms.

#### Scenario: Question about content
- **WHEN** an editor asks "which posts are tagged prayer?"
- **THEN** the model calls the read tools and answers from the results

### Requirement: Acting as the signed-in user

Every tool call SHALL run with the signed-in user's permissions. A tool SHALL fail when that user couldn't do the same thing in the admin.

#### Scenario: Contributor asks to publish
- **WHEN** a user without publish permission asks the assistant to publish an entry
- **THEN** the tool fails with a permission error and nothing is published

### Requirement: Drafts without approval

The assistant SHALL create and update entries only as drafts, and SHALL return a link to each draft in the admin.

#### Scenario: Draft a post
- **WHEN** an editor asks for a new post about an event
- **THEN** a draft post exists, the live site is unchanged, and the reply links to the draft

### Requirement: Approval before changing the live site

Publishing, unpublishing and proposing code changes SHALL wait for the person in the chat to approve that specific call. A denied call SHALL have no effect.

#### Scenario: Approve publish
- **WHEN** the model calls `publishEntry` and the editor approves
- **THEN** the entry is published and the reply confirms it

#### Scenario: Deny publish
- **WHEN** the model calls `publishEntry` and the editor denies
- **THEN** the entry stays unpublished and the model is told the call was denied
