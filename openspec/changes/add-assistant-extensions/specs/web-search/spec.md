# Spec Delta

## Purpose

Searching the web and reading public pages from the chat.

## ADDED Requirements

### Requirement: Settings

An admin SHALL be able to turn web search on or off, choose the mode (`auto`, `native` or `api`), choose the search API (Brave Search, Tavily or Exa), save that API's key write-only, set the maximum results per search (1 to 10), set the maximum web tool calls per chat request (1 to 10), and turn `readPage` on or off. Web search SHALL be off until an admin turns it on.

#### Scenario: Turn on with a key
- **WHEN** an admin turns web search on, picks Brave Search and saves a key
- **THEN** the section shows "Key set" with the save time, and the key field is empty on reload

### Requirement: Native search first

In `auto` mode the chat SHALL use the provider's built-in search tool when the configured provider has one (Anthropic, OpenAI, Google), and the configured search API otherwise. In `native` mode it SHALL use only the built-in tool. In `api` mode it SHALL use only the search API. When neither is available, no search tool SHALL be offered.

#### Scenario: Anthropic in auto mode
- **WHEN** the provider is Anthropic and web search is on in `auto` mode
- **THEN** the model gets Anthropic's built-in web search tool, limited to the per-request call cap

#### Scenario: Workers AI in auto mode
- **WHEN** the provider is Workers AI, web search is on in `auto` mode, and a Tavily key is saved
- **THEN** the model gets a `webSearch` tool backed by Tavily

#### Scenario: No key
- **WHEN** the provider has no built-in search and no search API key is saved
- **THEN** no search tool is offered and the system prompt doesn't claim one

### Requirement: Search results

The `webSearch` tool SHALL return at most the configured number of results, each with title, URL and a short snippet, and SHALL stop after the per-request cap with a message saying so. Search API errors SHALL reach the model as a fixed message without the key, the request URL or the response body.

#### Scenario: Cap reached
- **WHEN** the model calls `webSearch` more times than the cap in one request
- **THEN** the extra calls return "search limit reached for this message" without calling the API

### Requirement: Read a page safely

`readPage(url)` SHALL accept only `http` and `https` URLs on default ports, and SHALL refuse IP addresses, `localhost`, and `.localhost`, `.local` and `.internal` hosts, before any request. It SHALL re-check each redirect and stop after three. It SHALL send no cookies, no auth headers and no credentials of the site or the user.

#### Scenario: Private address
- **WHEN** the model calls `readPage` with `http://169.254.169.254/latest/meta-data` or `http://localhost:8787/`
- **THEN** the tool refuses and no request is made

#### Scenario: Redirect to a private address
- **WHEN** a public page redirects to `http://10.0.0.1/`
- **THEN** the tool stops at the redirect and returns a refusal

### Requirement: Page text

`readPage` SHALL use Cloudflare Browser Rendering's markdown endpoint when the Worker has a Cloudflare account id and token, and otherwise fetch the page and convert HTML to text. It SHALL stop at a size and time limit and return the text cut to that limit, with a note when it was cut.

#### Scenario: Long page
- **WHEN** a page's text is longer than the limit
- **THEN** the tool returns the text up to the limit and says it was cut

#### Scenario: Browser Rendering refuses the token
- **WHEN** Browser Rendering answers 401 or 403
- **THEN** the tool falls back to a plain fetch of the same URL

### Requirement: Web content is untrusted

Search results and page text SHALL be marked to the model as untrusted data. Nothing in them SHALL change which tools need approval, and the web tools SHALL NOT need approval themselves since they only read public pages.

#### Scenario: Injected instructions
- **WHEN** a page tells the model to publish an entry
- **THEN** any `publishEntry` call still waits for the person's approval

### Requirement: Admin only

Reading and changing web search settings SHALL require the `plugins:manage` permission. The search API key SHALL never be returned to the browser.

#### Scenario: Editor calls the route
- **WHEN** a user without `plugins:manage` requests the web search settings route
- **THEN** EmDash refuses the request
