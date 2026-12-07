# Spec Delta

## Purpose

How chat messages render in the Assistant page.

## ADDED Requirements

### Requirement: GitHub-flavoured markdown

Assistant message text SHALL render as GitHub-flavoured markdown: headings, paragraphs, emphasis, strikethrough, ordered, unordered and task lists, tables, blockquotes, inline code, fenced code blocks, horizontal rules and autolinks. Task list checkboxes SHALL be read-only.

#### Scenario: Table
- **WHEN** the assistant replies with a GFM table
- **THEN** the chat shows a table with header cells, and a wide table scrolls inside its own box instead of widening the page

#### Scenario: Task list
- **WHEN** the reply contains `- [x] done` and `- [ ] todo`
- **THEN** the chat shows a checked and an unchecked checkbox that can't be toggled

### Requirement: No raw HTML

Raw HTML in a message SHALL NOT be rendered as HTML. Scripts, event handler attributes, `iframe`, `style` and `form` elements SHALL never reach the DOM from message text.

#### Scenario: HTML in a reply
- **WHEN** a reply contains `<img src=x onerror=alert(1)>` or `<script>alert(1)</script>`
- **THEN** the text is shown escaped or dropped, and no script runs

### Requirement: Safe links and images

Links SHALL only use `http`, `https`, `mailto` or same-origin relative URLs; other schemes such as `javascript:` and `data:` SHALL render as plain text. Links to another origin SHALL open in a new tab with `rel="noopener noreferrer"`. Images SHALL load only from `https` URLs; other images SHALL show their alt text instead.

#### Scenario: javascript link
- **WHEN** a reply contains `[click](javascript:alert(1))`
- **THEN** "click" renders without a link

#### Scenario: External link
- **WHEN** a reply links to `https://example.org/page`
- **THEN** the link has `target="_blank"` and `rel="noopener noreferrer"`

#### Scenario: http image
- **WHEN** a reply contains `![chart](http://example.org/chart.png)`
- **THEN** no image request is made and the text "chart" is shown

### Requirement: Code blocks

Fenced code blocks SHALL show the language, highlight syntax for known languages with a light or dark theme that follows the admin's theme, and offer a copy button that copies the code as plain text and announces success. The highlighter SHALL load only when a reply contains a code block, and code SHALL show unhighlighted until it has loaded.

#### Scenario: Copy code
- **WHEN** a person activates the copy button on a code block with the keyboard
- **THEN** the code is on the clipboard and a screen reader hears "Copied"

#### Scenario: Theme switch
- **WHEN** the admin switches from light to dark
- **THEN** highlighted code switches to the dark theme without a reload

### Requirement: Math and diagrams

Inline `$…$` and block `$$…$$` math SHALL render with KaTeX, loaded only when a reply contains math. Fenced `mermaid` blocks SHALL render as diagrams with mermaid in strict security mode, loaded only when a reply contains one, and only once the block's closing fence has arrived. A diagram that fails to render SHALL show its source as code with a short error.

#### Scenario: Mermaid while streaming
- **WHEN** a mermaid block is still streaming
- **THEN** its source shows as code, and the diagram renders after the closing fence arrives

#### Scenario: Invalid diagram
- **WHEN** a mermaid block has a syntax error
- **THEN** the source shows as code with "This diagram couldn't be drawn."

### Requirement: Streaming

A message SHALL render as it streams without showing broken markup: an unclosed code fence SHALL render as a code block, and partial tables, math and links SHALL render as text until complete. Rendering SHALL respect `prefers-reduced-motion`.

#### Scenario: Partial fence
- **WHEN** the stream has delivered "```ts\nconst a" and no closing fence
- **THEN** the chat shows a code block containing `const a`

### Requirement: User messages stay plain

User messages SHALL render as plain text with line breaks kept, and URLs in them SHALL become links under the same link rules.

#### Scenario: Markdown in a user message
- **WHEN** a person sends `**hello**`
- **THEN** the message shows the literal text `**hello**`

### Requirement: Readable in both themes

Rendered markdown SHALL use the admin's colour tokens, read correctly in light and dark mode, and keep a fluid layout with no fixed widths.

#### Scenario: Dark mode
- **WHEN** the admin is in dark mode
- **THEN** text, code, tables, blockquotes and diagrams use dark-mode colours with readable contrast
