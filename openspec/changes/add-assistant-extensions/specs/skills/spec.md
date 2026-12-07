# Spec Delta

## Purpose

Agent Skills (the `SKILL.md` format from agentskills.io) that an admin adds to the assistant, and how the model loads them during a chat.

## ADDED Requirements

### Requirement: Add a skill by pasting

An admin SHALL be able to paste a `SKILL.md`. The plugin SHALL parse its YAML front matter and require `name` (1 to 64 characters: lowercase letters, digits and single dashes, not starting or ending with a dash) and `description` (1 to 1024 characters). It SHALL keep `allowed-tools` when present and ignore other front matter keys. Names SHALL be unique.

#### Scenario: Valid skill
- **WHEN** an admin pastes a `SKILL.md` with `name: newsletter-voice` and a description
- **THEN** the skill is listed, enabled, with its name and description

#### Scenario: Missing description
- **WHEN** an admin pastes a `SKILL.md` without `description`
- **THEN** the save fails with a message naming the missing field and nothing is stored

#### Scenario: Front matter isn't data
- **WHEN** the front matter uses YAML tags, anchors that expand to more than the size limit, or isn't a mapping
- **THEN** the save fails and nothing is stored

### Requirement: Import from GitHub

An admin SHALL be able to import a skill from a public GitHub URL that names a folder containing `SKILL.md` or the `SKILL.md` file itself. The import SHALL fetch `SKILL.md` and the text files under the same folder, from `github.com`, `api.github.com` and `raw.githubusercontent.com` only, within limits on file count, file size, total size and time. Files that aren't UTF-8 text SHALL be skipped and listed.

#### Scenario: Import a folder
- **WHEN** an admin imports `https://github.com/acme/skills/tree/main/newsletter-voice`
- **THEN** the skill is stored with its `SKILL.md` body and its reference files, and the section lists the files and the source URL

#### Scenario: Too large
- **WHEN** the folder holds more files or bytes than the limits
- **THEN** the import fails with a message giving the limit and nothing is stored

#### Scenario: Other hosts
- **WHEN** an admin imports a URL on a host other than `github.com` or `raw.githubusercontent.com`
- **THEN** the import is refused without a request to that host

### Requirement: Progressive disclosure

When at least one skill is enabled, the system prompt SHALL list each enabled skill's name and description only. The model SHALL be offered `loadSkill(name)`, which returns the skill body, and `readSkillFile(name, path)`, which returns one reference file. Neither tool SHALL need approval. Skill text SHALL be treated as instructions from the admin, and file paths SHALL be matched exactly against the stored files.

#### Scenario: Load a skill
- **WHEN** the model calls `loadSkill` with an enabled skill's name
- **THEN** the result is the skill's body and the list of its file paths

#### Scenario: Path outside the skill
- **WHEN** the model calls `readSkillFile` with `../other/SKILL.md` or a path the skill doesn't have
- **THEN** the tool returns "not found" and no other skill's file is read

#### Scenario: No skills
- **WHEN** no skill is enabled
- **THEN** the model isn't offered `loadSkill` or `readSkillFile` and the system prompt lists no skills

### Requirement: Enable and disable

An admin SHALL be able to enable, disable, edit and delete each skill. A disabled skill SHALL NOT appear in the prompt and SHALL NOT load.

#### Scenario: Disable a skill
- **WHEN** an admin disables `newsletter-voice`
- **THEN** the next chat request doesn't list it and `loadSkill("newsletter-voice")` returns "not found"

### Requirement: Admin only

Reading and changing skills SHALL require the `plugins:manage` permission.

#### Scenario: Editor calls the route
- **WHEN** a user without `plugins:manage` requests any skills route
- **THEN** EmDash refuses the request
