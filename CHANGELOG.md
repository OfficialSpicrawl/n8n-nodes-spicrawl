# Changelog

## 0.2.0

- New **Resource** parameter on the Spicrawl node. It defaults to **Page**, which holds Scrape URL and Batch Scrape unchanged, so existing workflows keep working with no edit.
- New resources: **Job** (Search), **Brand** (Get), **Monitor** (Create, Get, Get Many, Update, Delete, Check Now, Get Changes) and **Webhook** (Create, Get Many, Delete, Send Test). All are usable as AI Agent tools.
- New **Spicrawl Trigger** node: registers a webhook endpoint when the workflow is activated, verifies `X-Spicrawl-Signature`, ignores `ping`, drops repeated deliveries, and can attach a monitor to the endpoint.

## 0.1.3

- Node codex file: `node` is now the fully-qualified node identifier `n8n-nodes-spicrawl.spicrawl` (`<package>.<node name>`), as n8n's verification review requires. It was the bare package name. No code change.

## 0.1.2

- Discoverability, no code change. `package.json` description and keywords now say what the node does (web scraping, Markdown, data extraction, AI Agent tool).
- Node codex file: added `Data & Storage` to the categories and search aliases (scrape, crawl, web, html, markdown, extract, website and others) for n8n's in-app node search.
- Node description in the node panel names the output formats, CSS selector extraction and batch scraping.
- README: opens with a direct answer to "How do I scrape a website in n8n?", and adds a quick start, use cases and an FAQ (JavaScript sites, AI Agent tool, free tier, field extraction). Links the n8n guide at docs.spicrawl.com/agents/n8n.

## 0.1.1

- Source moved from the `n8n/` folder of `OfficialSpicrawl/agent-plugins` to its own repository, `OfficialSpicrawl/n8n-nodes-spicrawl`, with the package at the repository root (`credentials/`, `nodes/`, `package.json`). n8n's verification reads the credential file from the repository root and could not find it in a subfolder.
- `repository`, `homepage` and `bugs` in `package.json` point at the new repository. No code change.
## 0.1.0

- Initial release: `Spicrawl` node with Scrape URL and Batch Scrape, and the `Spicrawl API` credential.
