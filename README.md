# n8n-nodes-spicrawl: web scraping node for n8n

[![npm version](https://img.shields.io/npm/v/n8n-nodes-spicrawl.svg)](https://www.npmjs.com/package/n8n-nodes-spicrawl)
[![npm downloads](https://img.shields.io/npm/dm/n8n-nodes-spicrawl.svg)](https://www.npmjs.com/package/n8n-nodes-spicrawl)

**How do I scrape a website in n8n?** Install the community node `n8n-nodes-spicrawl`, add the **Spicrawl** node to a workflow, paste a [Spicrawl](https://spicrawl.com) API key into its credential, enter the page URL and run the node. It returns the page as Markdown, HTML, text, a PDF or JSON. Pages built by JavaScript work with no setup, because **Rendering** defaults to Auto. Add **Extract Fields (JSON)** to pull named fields out with CSS selectors, or use **Batch Scrape** to scrape a list of URLs as one job. An **AI Agent** node can call it as a tool. The full guide is at [docs.spicrawl.com/agents/n8n](https://docs.spicrawl.com/agents/n8n).

This is an n8n community node. It lets you use [Spicrawl](https://spicrawl.com) in your n8n workflows.

Spicrawl is a web scraping API. It fetches any URL and returns it as clean markdown, HTML, text, a PDF or structured JSON. It renders JavaScript when a page needs it, and runs large URL lists as batch jobs.

[n8n](https://n8n.io/) is a [fair-code licensed](https://docs.n8n.io/reference/license/) workflow automation platform.

Also available as an MCP server: [Smithery](https://smithery.ai/servers/spicrawl/web-scraper) · [MCP Registry](https://registry.modelcontextprotocol.io/v0/servers?search=io.github.OfficialSpicrawl/mcp)

[Quick start](#quick-start)
[Use cases](#use-cases)
[Installation](#installation)
[Operations](#operations)
[Credentials](#credentials)
[Usage](#usage)
[Examples](#examples)
[FAQ](#faq)
[Troubleshooting](#troubleshooting)
[Compatibility](#compatibility)
[Resources](#resources)
[Version history](#version-history)

## Quick start

1. **Install the node.** The node is verified by n8n. In the node panel, search `Spicrawl` and select **Install node**, on n8n Cloud or self-hosted. On self-hosted n8n you can also open **Settings > Community Nodes > Install**, enter `n8n-nodes-spicrawl` and accept the prompt. More in [Installation](#installation).
2. **Add your API key.** Create a key at [app.spicrawl.com](https://app.spicrawl.com) with the `scrape` scope, then add a **Spicrawl API** credential in n8n and paste the key into **API Key**.
3. **Scrape a page.** Add a **Spicrawl** node, set **URL** to the page, leave **Response Format** on Markdown and select **Execute step**. The page is in the `content` field of the output item.

For a ready-made workflow, import an example from [Examples](#examples).

## Use cases

- **Feed web pages to an AI model or a RAG pipeline.** Markdown output is much smaller than HTML, so it costs fewer tokens to send to a model.
- **Give an AI Agent a web page reader.** The node can be used as an AI Agent tool, so the agent supplies the URL and reads the page itself.
- **Extract fields from product, listing or article pages.** Map field names to CSS selectors and get structured JSON back under `data`. Run it on a schedule to track changes over time.
- **Scrape a list of URLs from a spreadsheet, feed or database.** Batch Scrape takes up to 10,000 URLs from a previous node and returns one item per URL.
- **Archive a page.** Save a page as HTML, a PDF or a screenshot and send it to Google Drive, email or a file.

## Installation

The node is verified by n8n, so it installs from inside n8n on both n8n Cloud and self-hosted n8n:

1. In a workflow, open the node panel and search for `Spicrawl`.
2. Select the result with the **Verified** badge (actions **Scrape page** and **Batch scrape pages**), then select **Install node**.

On self-hosted n8n you can instead install the package by name. As the instance owner, open **Settings > Community Nodes > Install**, enter `n8n-nodes-spicrawl` and accept the prompt. See the [installation guide](https://docs.n8n.io/integrations/community-nodes/installation/) in the n8n community nodes documentation.

## Operations

The **Spicrawl** node groups its operations by **Resource**. Workflows built with earlier versions have no Resource and keep working: it defaults to **Page**.

| Resource | Operation | What it does |
|---|---|---|
| **Page** | **Scrape URL** | Fetches one page and returns it as markdown, HTML, text, a PDF (binary) or a JSON envelope. Can also extract fields with CSS selectors, return page metadata and links, and capture a screenshot (binary). |
| **Page** | **Batch Scrape** | Submits a list of URLs as one job, waits for it to finish, then returns one output item per URL. Takes the URLs from a text list or from the input items. |
| **Job** | **Search** | Searches Spicrawl's index of open job postings and returns one output item per posting. Every filter of `POST /v1/jobs/search` is an option (title, companies, region, workplace, platforms, seniority, skills, salary, posted within, and more). **Return All** follows `next_cursor` until the results end; otherwise **Limit** (1 to 50) applies. Costs 2 credits per request, plus 5 per posting with contacts when Find Contacts is on. |
| **Brand** | **Get** | Reads a site's name, logos, icons, colors, fonts, images, videos and social links. Choose the sections in **Include**, or leave it empty for all. Costs 8 credits. |
| **Monitor** | **Create**, **Get**, **Get Many**, **Update**, **Delete**, **Check Now**, **Get Changes** | Watch a page or a whole site for changes. Get Changes returns one item per confirmed change, newest first. Update with Enabled on turns a disabled monitor back on. |
| **Webhook** | **Create**, **Get Many**, **Delete**, **Send Test** | Manage webhook endpoints. Create returns the signing secret once, in its output: store it. |

The node is marked as usable as a tool, so an **AI Agent** node can call every operation. Job Search and Brand Get are the useful ones for an agent.

### Spicrawl Trigger

The **Spicrawl Trigger** node starts a workflow from a Spicrawl webhook. When you activate the workflow it registers an endpoint with `POST /v1/webhooks` for the events you choose (**Batch Completed**, **Batch Failed**, **Monitor Changed**, **Monitor Failed**), and removes it again when you deactivate it. The endpoint ID and signing secret are kept in the node's static data.

- Every delivery's `X-Spicrawl-Signature` is checked against the stored secret (HMAC-SHA256 over `<t>.<raw body>`, with a 300-second tolerance). A delivery that fails the check gets a `401` and starts nothing.
- `ping` deliveries (from Webhook > Send Test) are acknowledged and do not start the workflow.
- The workflow receives the event envelope (`id`, `type`, `created`, `data`). A repeated delivery id, which is a retry of one event, is dropped.
- **Monitor ID** (optional) points that monitor at the new endpoint when the workflow is activated. The events must include Monitor Changed or Monitor Failed.
- The API key needs the `webhooks` scope (and `monitors` for Monitor ID). n8n must be reachable from the internet over HTTPS, since the API accepts `https://` URLs only.

### Rendering tiers

Every page is loaded by the cheapest tier that can do what you asked for.

| Tier | Choose it with | Use it for |
|---|---|---|
| `fetch` | Rendering: Fetch | Always a plain HTTP request, no JavaScript and no escalation. |
| `js` | Rendering: JavaScript | Always render with JavaScript (1 credit). Use it when a page loads part of its content with scripts or you set a wait selector. Wait For Selector, Wait After Load and Block Resources need JavaScript or Auto. |
| `browser` | Chosen for you | Screenshots and PDFs, or Auto when a page needs a full browser. Costs the most. |

**Rendering: Auto** (Scrape URL only, the default) starts with `fetch` and escalates to `js`, then `browser`, only if the page is blocked or empty. A page that returns some content but builds the rest with scripts stays on `fetch`; choose JavaScript for it. You pay for the tier that worked: 1 credit for fetch or JavaScript, 2 for a full browser. Batch Scrape defaults to Fetch. See [Credits](https://docs.spicrawl.com/credits) for current prices. A request that fails costs nothing.

### Scrape URL parameters

| Parameter | API field | Notes |
|---|---|---|
| URL | `url` | Required. `http://` or `https://`. |
| Response Format | `response_format` | Markdown (default), HTML, Text, JSON Envelope, PDF. |
| Rendering | `js_render`, `mode` | Auto (default), Fetch (`js_render: false`) or JavaScript (`js_render: true`). |
| Simplify | | On by default. Returns the 10 most useful fields. Turn it off for the complete response. |

Options:

| Option | API field | Notes |
|---|---|---|
| Auto-Parse Page Metadata | `autoparse` | JSON-LD, OpenGraph, Twitter Card, microdata. Returned under `data`. |
| Block Resources | `block_resources` | Image, Font, Media, Script, Stylesheet. Needs JavaScript or Auto. |
| Bypass Cache | `cache` | Sends `cache: false`. A cache hit is billed like the fetch that stored it. |
| Cache TTL (Seconds) | `cache_ttl` | Cannot be combined with Bypass Cache. |
| Custom Headers | `custom_headers` | Sent to the target site. |
| Extract Fields (JSON) | `extract` | A map of field name to CSS selector, or a JSON Schema with selectors. Returned under `data`. |
| Main Content Only | `main_content_only` | Strips navigation, footers and sidebars. |
| Max Cost (Credits) | `max_cost` | Refuses the request, free of charge, if it could cost more. |
| Proxy URL | `proxy` | Your own proxy. Residential proxies work best on protected sites. |
| Return Links | `links` | All absolute links on the page, under `links`. |
| Screenshot, Screenshot Format, Screenshot Full Page | `screenshot`, `screenshot_format`, `screenshot_fullpage` | The image is returned as binary data in the `screenshot` property. |
| Wait After Load (Ms) | `wait` | Needs JavaScript or Auto. |
| Wait For Selector | `wait_for` | CSS selector. Needs JavaScript or Auto. |

### Batch Scrape parameters

| Parameter | API field | Notes |
|---|---|---|
| URL Source | | Text List (one URL per line) or Input Items (one URL from each input item, default expression `{{ $json.url }}`). Up to 10,000 URLs. |
| Response Format | `response_format` | Markdown (default), HTML or Text. |
| Rendering | `js_render` | Fetch or JavaScript. |
| Simplify | | On by default. |

Options: Block Resources, Concurrency, Credit Budget, Custom Headers, Failure Threshold, Job Name, Main Content Only, Max Attempts, Max Cost Per Page (Credits), Max Wait (Minutes), Poll Interval (Seconds), Proxy URL, Wait After Load (Ms), Wait For Selector.

Batch jobs run each URL as one fetch or one render. Extraction, screenshots, PDFs, actions, Auto rendering and the result cache are not available in a batch; the API refuses them with a `400` that names each offending field, and nothing is charged. Use Scrape URL for those.

Batch Scrape runs once for all input items, not once per item. The job is polled until it finishes (or Max Wait is reached), then every finished page is returned.

## Credentials

You need a Spicrawl account and an API key.

1. Sign in at [app.spicrawl.com](https://app.spicrawl.com) and open **API Keys**.
2. Create a key. Live keys start with `spicrawl_live_` and spend credits. Test keys start with `spicrawl_test_`.
3. Give the key the `scrape` scope for Scrape URL, Job Search and Brand, the `batch` scope for Batch Scrape, the `monitors` scope for Monitor operations and the `webhooks` scope for Webhook operations and the Spicrawl Trigger.
4. In n8n, create a **Spicrawl API** credential and paste the key into **API Key**.

n8n tests the credential by listing your recent requests, which works with any valid key. See [Authentication](https://docs.spicrawl.com/authentication).

## Usage

### Output of Scrape URL

With **Simplify** on you get these fields, when they apply:

| Field | Meaning |
|---|---|
| `url`, `final_url` | The URL you asked for and the URL after redirects. |
| `status` | The status the target site answered with. A blocked or missing page is still a successful call: check `status`. |
| `content` | The page in the chosen format. |
| `credits` | Credits charged for this request. |
| `warnings` | Advisories from the API, for example that the format was changed to JSON. |
| `data`, `empty_fields` | Extracted fields. `empty_fields` lists selectors that matched nothing, which is the first sign a site changed. |
| `links` | Links found on the page. |
| `request_id` | Quote it to Spicrawl support. |

Turn Simplify off to also get `engine` (the tier that served the page), `credits_remaining`, `cache_state`, `proxy_source` and the rest of the JSON envelope. PDFs and screenshots always arrive as binary data, whatever Simplify is set to.

### Output of Batch Scrape

One item per finished URL, in submission order:

| Field | Meaning |
|---|---|
| `seq` | Position of the URL in the job, starting at 0. With Input Items it is the index of the input item. |
| `url` | The URL as submitted. |
| `status` | `succeeded`, `failed`, `cancelled` or `skipped`. |
| `http_status` | The status the target site answered with. |
| `content` | The page in the chosen format. |
| `content_state` | Present only when `content` is missing: `truncated` (over 512 KiB), `omitted` or `unavailable`. |
| `credits` | Credits charged for this URL. Only succeeded pages are charged. |
| `error` | `code` and `retryable` for a failed URL. |
| `batch_id`, `batch_status` | The job, and how it ended (`completed`, `failed` or `cancelled`). |

Failed URLs are returned too, so filter on `status` with an **IF** or **Filter** node. If nothing finished, the node returns the job itself so you can see why.

Batch results stay readable for 72 hours. If the job does not finish within **Max Wait**, the node stops with an error that names the job ID; the job keeps running and finished pages are still charged.

### Notes

- Scraping is not idempotent: every call is charged, including cache hits. Use n8n's **Retry On Fail** for errors marked retryable, not for successful calls.
- Errors from the API are shown with their stable code, for example `ERR::AUTH::INSUFFICIENT_SCOPE`, plus the API's hint and the request ID.
- Use the markdown format when the output goes to an AI model: it is much smaller than HTML.

## Examples

Import an example with **Workflow menu > Import from URL or clipboard**. Select your credential on the Spicrawl node afterwards.

### Scrape a page to markdown

```json
{
  "nodes": [
    {
      "name": "When clicking Test workflow",
      "type": "n8n-nodes-base.manualTrigger",
      "typeVersion": 1,
      "position": [0, 0],
      "parameters": {}
    },
    {
      "name": "Spicrawl",
      "type": "n8n-nodes-spicrawl.spicrawl",
      "typeVersion": 1,
      "position": [220, 0],
      "parameters": {
        "operation": "scrape",
        "url": "https://example.com",
        "responseFormat": "markdown",
        "rendering": "fetch",
        "simplify": true,
        "options": {}
      }
    }
  ],
  "connections": {
    "When clicking Test workflow": {
      "main": [[{ "node": "Spicrawl", "type": "main", "index": 0 }]]
    }
  }
}
```

### Extract product fields from a JavaScript page

Leave Rendering on Auto (or set JavaScript), then add the options Wait For Selector (`.price`) and Extract Fields (JSON):

```json
{
  "title": "h1",
  "price": ".price",
  "images": { "selector": ".gallery img", "kind": "list", "output": "attr", "attribute": "src" },
  "next_page": "a.next@href"
}
```

The fields come back under `data`:

```json
{
  "url": "https://example.com/products/42",
  "status": 200,
  "credits": 3,
  "data": { "title": "Walnut Desk", "price": "$349.00", "images": ["https://example.com/img/desk-1.jpg"] },
  "empty_fields": ["next_page"]
}
```

### Take a screenshot

Add the options Screenshot and Screenshot Full Page. The image arrives in the binary property `screenshot`, ready for a **Write Binary File**, **Google Drive** or **Send Email** node. The call uses the `browser` tier.

### Batch scrape a list of URLs

```json
{
  "nodes": [
    {
      "name": "When clicking Test workflow",
      "type": "n8n-nodes-base.manualTrigger",
      "typeVersion": 1,
      "position": [0, 0],
      "parameters": {}
    },
    {
      "name": "Spicrawl",
      "type": "n8n-nodes-spicrawl.spicrawl",
      "typeVersion": 1,
      "position": [220, 0],
      "parameters": {
        "operation": "batch",
        "urlSource": "list",
        "urls": "https://example.com/products/1\nhttps://example.com/products/2",
        "responseFormat": "markdown",
        "rendering": "js",
        "simplify": true,
        "batchOptions": { "jobName": "nightly-catalog", "concurrency": 20 }
      }
    }
  ],
  "connections": {
    "When clicking Test workflow": {
      "main": [[{ "node": "Spicrawl", "type": "main", "index": 0 }]]
    }
  }
}
```

To scrape URLs that come from a previous node (a Google Sheet, an RSS feed, a database), set URL Source to Input Items and point URL at the field, for example `{{ $json.link }}`.

### Give an AI agent a web page reader

Add a Spicrawl node to an **AI Agent** node's tools. The agent fills in the URL and picks the options it needs. Keep Response Format on Markdown, and set **Max Cost (Credits)** so one tool call can never spend more than you intend.

## FAQ

### Can it scrape JavaScript-rendered websites?

Yes, with no setup. **Rendering** defaults to **Auto**, which starts with a plain fetch and escalates to JavaScript rendering, then a full browser, only if the page is blocked or empty. If a page returns some content but loads the rest with scripts, set it to **JavaScript** to always render (1 credit), and add **Wait For Selector** or **Wait After Load (Ms)** when content appears late. Some protected sites refuse automated requests; the **Proxy URL** option sends the request through your own proxy. Always check `status` in the output, because a blocked page is still a successful node run.

### Can I use it as an AI Agent tool?

Yes. The node is marked as usable as a tool, so an **AI Agent** node can call both Scrape URL and Batch Scrape. On self-hosted n8n, set the environment variable `N8N_COMMUNITY_PACKAGES_ALLOW_TOOL_USAGE=true` and restart n8n, otherwise n8n does not offer community nodes as agent tools. Keep Response Format on Markdown and set **Max Cost (Credits)** so one tool call cannot spend more than you intend. See [Use Spicrawl as an AI Agent tool](https://docs.spicrawl.com/agents/n8n#use-spicrawl-as-an-ai-agent-tool).

### Is there a free tier?

Yes. Every Spicrawl organization gets 1,000 free credits per month. Auto charges 1 credit for a fetch or JavaScript render and 2 for a full browser, so a month covers up to 1,000 typical pages. A request that fails costs nothing. See [Credits](https://docs.spicrawl.com/credits) for the current price list.

### How do I extract specific fields from a page?

Add the option **Extract Fields (JSON)** to Scrape URL and give it a map of field name to CSS selector, for example `{"title": "h1", "price": ".price"}`. The values come back under `data`, and `empty_fields` lists every selector that matched nothing, which is the first sign a site changed its markup. Extraction costs no extra credits. For pages built by JavaScript, leave Rendering on Auto (or set JavaScript) and add **Wait For Selector**. See [Extract product fields from a JavaScript page](#extract-product-fields-from-a-javascript-page).

### How is this different from the HTTP Request node?

The HTTP Request node returns the raw response and does not run JavaScript. The Spicrawl node converts the page to Markdown, text or extracted fields, can render JavaScript, and runs a list of URLs as one batch job.

## Troubleshooting

| Error code | What it means | What to do |
|---|---|---|
| `ERR::AUTH::INVALID_KEY`, `ERR::AUTH::MISSING_KEY` | The key is wrong or empty. | Copy the key again into the credential. |
| `ERR::AUTH::INSUFFICIENT_SCOPE` | The key lacks the scope for this operation. | Use a key with `scrape` (Scrape URL) or `batch` (Batch Scrape). |
| `ERR::REQUEST::INCOMPATIBLE_FLAGS` | An option needs another one, for example Wait For Selector needs JavaScript or Auto rendering. | Change Rendering. |
| `ERR::LIMIT::QUOTA_EXCEEDED` | The monthly credit allowance cannot cover the request. | Submit fewer URLs, set Max Cost, or add credits. |
| `ERR::LIMIT::RATE_LIMITED`, `ERR::LIMIT::CONCURRENCY_EXCEEDED` (HTTP 429) | Too many requests per second, or too many in flight. Both are retryable and free. | Enable Retry On Fail on the node, or use Batch Scrape. |

The full list is in the [error catalogue](https://docs.spicrawl.com/errors).

## Compatibility

Developed against n8n 2.x with `n8n-workflow` 2.42 (`n8nNodesApiVersion` 1). The package has no runtime dependencies.

## Resources

- [Spicrawl in n8n: the full guide](https://docs.spicrawl.com/agents/n8n)
- [Source code and issues](https://github.com/OfficialSpicrawl/n8n-nodes-spicrawl)
- [n8n community nodes documentation](https://docs.n8n.io/integrations/#community-nodes)
- [Spicrawl documentation](https://docs.spicrawl.com)
- [Scrape API reference](https://docs.spicrawl.com/api-reference/introduction)
- [Batch jobs guide](https://docs.spicrawl.com/guides/batch)
- [Structured data extraction guide](https://docs.spicrawl.com/guides/structured-data)

## Version history

See [CHANGELOG.md](CHANGELOG.md).

- **Unreleased**: Job, Brand, Monitor and Webhook resources, and the Spicrawl Trigger node.
- **0.1.2**: Documentation and package metadata for discoverability. No code change.
- **0.1.1**: Source moved to its own repository, with the package at the repository root. No code change.
- **0.1.0**: Scrape URL and Batch Scrape.

## License

[MIT](LICENSE.md)
