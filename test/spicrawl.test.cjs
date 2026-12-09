// Unit tests for the Spicrawl node: the resource switch (and v1 workflows without it), Job, Brand,
// Monitor and Webhook. Runs the built node against a hand-written fake of IExecuteFunctions.
// Usage: npm run build && npm test
const path = require('path');
const assert = require('assert/strict');
const { describe, test } = require('node:test');
const { NodeApiError, NodeOperationError } = require('n8n-workflow');

const PROJ = path.join(__dirname, '..');
const { Spicrawl } = require(path.join(PROJ, 'dist/nodes/Spicrawl/Spicrawl.node.js'));
const API = 'https://api.spicrawl.com';

// ---------- fakes ----------

const json = (statusCode, body, headers = {}) => ({
	statusCode,
	body: body === undefined ? '' : JSON.stringify(body),
	headers: { 'content-type': 'application/json', ...headers },
});
const problem = (statusCode, code, detail) =>
	json(statusCode, { code, title: 'x', detail, retryable: false, request_id: 'R1' });

// `reply` is a list of responses (one per request, in order) or a function (request) => response.
function makeCtx({ params, inputs = [{ json: {} }], reply = [], continueOnFail = false }) {
	const calls = [];
	const queue = Array.isArray(reply) ? [...reply] : null;
	const ctx = {
		getNode: () => ({ name: 'Spicrawl', type: 'n8n-nodes-spicrawl.spicrawl', typeVersion: 1 }),
		getInputData: () => inputs,
		continueOnFail: () => continueOnFail,
		// Like n8n: a missing parameter is the fallback when one is given, an error otherwise.
		getNodeParameter(name, i, fallback) {
			if (!(name in params)) {
				if (arguments.length >= 3) return fallback;
				throw new Error(`Could not get parameter "${name}"`);
			}
			const v = params[name];
			return typeof v === 'function' ? v(i) : v;
		},
		helpers: {
			prepareBinaryData: async (buf, fileName, mimeType) => ({
				data: Buffer.from(buf).toString('base64'),
				fileName,
				mimeType,
			}),
			async httpRequestWithAuthentication(credType, o) {
				assert.equal(credType, 'spicrawlApi');
				assert.equal(this, ctx, 'called with the node context as this');
				calls.push(o);
				const res = queue ? queue.shift() : reply(o);
				if (!res) throw new Error(`unexpected request ${o.method} ${o.url}`);
				return res;
			},
		},
	};
	return { ctx, calls };
}

async function run(opts) {
	const { ctx, calls } = makeCtx(opts);
	const [out] = await new Spicrawl().execute.call(ctx);
	return { out, calls };
}

async function runError(opts) {
	const { ctx, calls } = makeCtx(opts);
	const error = await new Spicrawl().execute.call(ctx).then(
		() => assert.fail('expected an error'),
		(e) => e,
	);
	return { error, calls };
}

// The body as it goes over the wire (undefined keys dropped).
const wire = (o) => (o.body === undefined ? undefined : JSON.parse(JSON.stringify(o.body)));
const req = (o) => ({ method: o.method, url: o.url.replace(API, ''), body: wire(o), qs: o.qs });

// ---------- backward compatibility ----------

describe('v1 workflows without `resource`', () => {
	const scrapeParams = {
		operation: 'scrape',
		url: ' https://example.com ',
		responseFormat: 'markdown',
		rendering: 'fetch',
		simplify: true,
		options: {},
	};
	const markdown = {
		statusCode: 200,
		body: '# hi',
		headers: { 'content-type': 'text/markdown', 'x-target-status': '200', 'x-credits-charged': '1' },
	};

	test('Scrape URL sends exactly the v1 request', async () => {
		const { out, calls } = await run({ params: scrapeParams, reply: [markdown] });
		assert.equal(calls.length, 1);
		assert.deepEqual(calls[0], {
			method: 'POST',
			url: `${API}/v1/scrape`,
			headers: { 'Content-Type': 'application/json' },
			body: { url: 'https://example.com', response_format: 'markdown', js_render: false },
			qs: undefined,
			encoding: 'text',
			returnFullResponse: true,
			ignoreHttpStatusErrors: true,
			timeout: 180000,
		});
		assert.equal(out[0].json.content, '# hi');
		assert.equal(out[0].json.credits, 1);
		assert.deepEqual(out[0].pairedItem, { item: 0 });
	});

	test('Scrape URL with resource=page sends the same request as without it', async () => {
		const a = await run({ params: scrapeParams, reply: [markdown] });
		const b = await run({ params: { ...scrapeParams, resource: 'page' }, reply: [markdown] });
		assert.deepEqual(b.calls, a.calls);
		assert.deepEqual(b.out, a.out);
	});

	test('Scrape URL still runs once per input item', async () => {
		const { out, calls } = await run({
			params: { ...scrapeParams, url: (i) => `https://e.com/${i}` },
			inputs: [{ json: {} }, { json: {} }],
			reply: [markdown, markdown],
		});
		assert.deepEqual(
			calls.map((c) => c.body.url),
			['https://e.com/0', 'https://e.com/1'],
		);
		assert.deepEqual(
			out.map((x) => x.pairedItem.item),
			[0, 1],
		);
	});

	const batchParams = {
		operation: 'batch',
		urlSource: 'list',
		urls: 'https://e.com/0\nhttps://e.com/1',
		responseFormat: 'markdown',
		rendering: 'js',
		simplify: true,
		batchOptions: {},
	};
	const batchReplies = () => [
		json(202, { id: 'JOB1', status: 'completed', total_items: 2 }),
		{
			statusCode: 200,
			headers: { 'content-type': 'application/x-ndjson' },
			body:
				[0, 1]
					.map((seq) =>
						JSON.stringify({ seq, url: `https://e.com/${seq}`, status: 'succeeded', credits_micro: 1e6, result: { content: `p${seq}` } }),
					)
					.join('\n') + '\n',
		},
	];

	test('Batch Scrape sends exactly the v1 requests, once for all items', async () => {
		const { out, calls } = await run({
			params: batchParams,
			inputs: [{ json: {} }, { json: {} }, { json: {} }],
			reply: batchReplies(),
		});
		assert.deepEqual(calls.map(req), [
			{
				method: 'POST',
				url: '/v1/batch',
				body: { urls: ['https://e.com/0', 'https://e.com/1'], response_format: 'markdown', js_render: true },
				qs: undefined,
			},
			{ method: 'GET', url: '/v1/batch/JOB1/results', body: undefined, qs: { limit: 50, cursor: undefined } },
		]);
		assert.deepEqual(
			out.map((x) => x.json.content),
			['p0', 'p1'],
		);
	});

	test('Batch Scrape with resource=page sends the same requests as without it', async () => {
		const a = await run({ params: batchParams, reply: batchReplies() });
		const b = await run({ params: { ...batchParams, resource: 'page' }, reply: batchReplies() });
		assert.deepEqual(b.calls, a.calls);
		assert.deepEqual(b.out, a.out);
	});

	test('the resource parameter defaults to page and Page keeps its v1 operations', () => {
		const props = new Spicrawl().description.properties;
		const resource = props.find((p) => p.name === 'resource');
		assert.equal(resource.default, 'page');
		const pageOp = props.find(
			(p) => p.name === 'operation' && p.displayOptions?.show?.resource?.includes('page'),
		);
		assert.equal(pageOp.default, 'scrape');
		assert.deepEqual(pageOp.options.map((o) => o.value).sort(), ['batch', 'scrape']);
	});
});

// ---------- Job: Search ----------

describe('Job: Search', () => {
	const params = (jobOptions, extra = {}) => ({
		resource: 'job',
		operation: 'search',
		returnAll: false,
		limit: 25,
		jobOptions,
		...extra,
	});
	const page = (ids, next_cursor) => json(200, { jobs: ids.map((id) => ({ id })), next_cursor, credits_used: 2 });

	test('sends only the fields that are set', async () => {
		const { calls } = await run({
			params: params(
				{
					title: 'designer',
					companies: ' Acme, , Beta ',
					skills: '',
					workplace: ['remote'],
					platforms: [],
					seniority: [],
					employmentType: [],
					postingId: '',
					region: '',
					salaryMin: 0,
					salaryCurrency: 'USD',
					status: '',
					includeDescription: false,
					findContacts: false,
					visaSponsorship: false,
				},
				{ limit: 5 },
			),
			reply: [page([])],
		});
		assert.deepEqual(req(calls[0]), {
			method: 'POST',
			url: '/v1/jobs/search',
			body: { title: 'designer', companies: ['Acme', 'Beta'], workplace: ['remote'], visa_sponsorship: false, limit: 5 },
			qs: undefined,
		});
	});

	test('maps every option to its API field', async () => {
		const { calls } = await run({
			params: params({
				title: 't',
				postingId: 'p1',
				postedWithin: '24h',
				firstSeenWithin: '7d',
				region: 'Berlin',
				country: 'DE',
				language: 'de',
				status: 'any',
				workplace: ['hybrid'],
				platforms: ['lever'],
				seniority: ['senior'],
				employmentType: ['full_time'],
				companies: 'Acme',
				skills: 'go, rust',
				visaSponsorship: true,
				salaryMin: 90000,
				salaryCurrency: 'EUR',
				includeDescription: true,
				findContacts: true,
			}),
			reply: [page([])],
		});
		assert.deepEqual(wire(calls[0]), {
			title: 't',
			posting_id: 'p1',
			posted_within: '24h',
			first_seen_within: '7d',
			region: 'Berlin',
			country: 'DE',
			language: 'de',
			status: 'any',
			workplace: ['hybrid'],
			platforms: ['lever'],
			seniority: ['senior'],
			employment_type: ['full_time'],
			companies: ['Acme'],
			skills: ['go', 'rust'],
			visa_sponsorship: true,
			salary_min: 90000,
			salary_currency: 'EUR',
			include_description: true,
			find_contacts: true,
			limit: 10,
		});
	});

	test('no options: only the limit', async () => {
		const { calls } = await run({ params: params({}), reply: [page([])] });
		assert.deepEqual(wire(calls[0]), { limit: 25 });
	});

	test('a limit makes one request and ignores next_cursor', async () => {
		const { out, calls } = await run({ params: params({ title: 'x' }, { limit: 2 }), reply: [page(['a', 'b'], 'c1')] });
		assert.equal(calls.length, 1);
		assert.deepEqual(
			out.map((x) => x.json.id),
			['a', 'b'],
		);
	});

	test('Return All follows next_cursor in pages of 50, one item per posting', async () => {
		const { out, calls } = await run({
			params: params({ title: 'x' }, { returnAll: true }),
			reply: [page(['a', 'b'], 'c1'), page(['c'], 'c2'), page(['d'])],
		});
		assert.deepEqual(
			calls.map((c) => wire(c)),
			[
				{ title: 'x', limit: 50 },
				{ title: 'x', limit: 50, cursor: 'c1' },
				{ title: 'x', limit: 50, cursor: 'c2' },
			],
		);
		assert.deepEqual(
			out.map((x) => x.json),
			[{ id: 'a' }, { id: 'b' }, { id: 'c' }, { id: 'd' }],
		);
		assert.ok(out.every((x) => x.pairedItem.item === 0));
	});

	test('Return All with Find Contacts pages by 10', async () => {
		const { calls } = await run({
			params: params({ title: 'x', findContacts: true }, { returnAll: true }),
			reply: [page(['a'], 'c1'), page(['b'])],
		});
		assert.deepEqual(
			calls.map((c) => wire(c).limit),
			[10, 10],
		);
		assert.equal(wire(calls[1]).cursor, 'c1');
	});

	test(
		'a limit above 10 with Find Contacts reads further pages until the limit',
		async () => {
			const { out } = await run({
				params: params({ title: 'x', findContacts: true }, { limit: 15 }),
				reply: [page(Array.from({ length: 10 }, (_, n) => `a${n}`), 'c1'), page(['b0', 'b1', 'b2', 'b3', 'b4'])],
			});
			assert.equal(out.length, 15);
		},
	);

	test('a response without jobs returns no items', async () => {
		const { out } = await run({ params: params({ title: 'x' }), reply: [json(200, { credits_used: 2 })] });
		assert.deepEqual(out, []);
	});

	test('each input item is its own search', async () => {
		const { out, calls } = await run({
			params: { ...params({}), jobOptions: (i) => ({ title: `t${i}` }) },
			inputs: [{ json: {} }, { json: {} }],
			reply: [page(['a']), page(['b'])],
		});
		assert.deepEqual(
			calls.map((c) => wire(c).title),
			['t0', 't1'],
		);
		assert.deepEqual(
			out.map((x) => [x.json.id, x.pairedItem.item]),
			[
				['a', 0],
				['b', 1],
			],
		);
	});

	test('an API error is a NodeApiError with the problem code, detail and request id', async () => {
		const { error } = await runError({
			params: params({}),
			reply: [problem(400, 'ERR::REQUEST::INVALID_PARAMETER', 'title or a filter is required')],
		});
		assert.ok(error instanceof NodeApiError);
		assert.equal(error.message, 'ERR::REQUEST::INVALID_PARAMETER: title or a filter is required');
		assert.equal(error.httpCode, '400');
		assert.match(error.description, /Request ID: R1/);
	});

	test('an error on a later page fails the search', async () => {
		const { error, calls } = await runError({
			params: params({ title: 'x' }, { returnAll: true }),
			reply: [page(['a'], 'c1'), problem(402, 'ERR::BILLING::NO_CREDITS', 'out of credits')],
		});
		assert.equal(calls.length, 2);
		assert.ok(error instanceof NodeApiError);
		assert.equal(error.httpCode, '402');
	});

	test('a non-JSON error body still becomes a NodeApiError', async () => {
		const { error } = await runError({
			params: params({ title: 'x' }),
			reply: [{ statusCode: 502, headers: { 'content-type': 'text/html' }, body: '<html>bad gateway</html>' }],
		});
		assert.ok(error instanceof NodeApiError);
		assert.equal(error.message, 'Spicrawl error: <html>bad gateway</html>');
	});

	test('a 2xx that is not JSON is a NodeOperationError', async () => {
		const { error } = await runError({
			params: params({ title: 'x' }),
			reply: [{ statusCode: 200, headers: {}, body: 'not json' }],
		});
		assert.ok(error instanceof NodeOperationError);
	});

	test('Continue On Fail: the failed item becomes an error item and the next item still runs', async () => {
		const { out, calls } = await run({
			params: params({ title: 'x' }),
			inputs: [{ json: {} }, { json: {} }],
			continueOnFail: true,
			reply: [problem(400, 'ERR::REQUEST::INVALID_PARAMETER', 'bad'), page(['b'])],
		});
		assert.equal(calls.length, 2);
		assert.deepEqual(out, [
			{ json: { error: 'ERR::REQUEST::INVALID_PARAMETER: bad' }, pairedItem: { item: 0 } },
			{ json: { id: 'b' }, pairedItem: { item: 1 } },
		]);
	});
});

// ---------- Brand: Get ----------

describe('Brand: Get', () => {
	const params = (extra = {}) => ({
		resource: 'brand',
		operation: 'get',
		brandUrl: ' https://example.com ',
		include: [],
		brandOptions: {},
		...extra,
	});

	test('sends the trimmed URL only, and returns the response as one item', async () => {
		const brand = { url: 'https://example.com', identity: { name: 'Ex' }, credits: 8 };
		const { out, calls } = await run({ params: params(), reply: [json(200, brand)] });
		assert.deepEqual(req(calls[0]), {
			method: 'POST',
			url: '/v1/brand',
			body: { url: 'https://example.com' },
			qs: undefined,
		});
		assert.deepEqual(out, [{ json: brand, pairedItem: { item: 0 } }]);
	});

	test('sends include and pages when set; pages 1 is the default and is left out', async () => {
		const a = await run({ params: params({ include: ['logos', 'colors'], brandOptions: { pages: 3 } }), reply: [json(200, {})] });
		assert.deepEqual(wire(a.calls[0]), { url: 'https://example.com', include: ['logos', 'colors'], pages: 3 });
		const b = await run({ params: params({ brandOptions: { pages: 1 } }), reply: [json(200, {})] });
		assert.deepEqual(wire(b.calls[0]), { url: 'https://example.com' });
	});

	test('an API error is a NodeApiError; Continue On Fail returns it as an item', async () => {
		const reply = () => [problem(422, 'ERR::TARGET::UNREACHABLE', 'could not load the site')];
		const { error } = await runError({ params: params(), reply: reply() });
		assert.ok(error instanceof NodeApiError);
		assert.equal(error.httpCode, '422');
		const { out } = await run({ params: params(), reply: reply(), continueOnFail: true });
		assert.deepEqual(out, [{ json: { error: 'ERR::TARGET::UNREACHABLE: could not load the site' }, pairedItem: { item: 0 } }]);
	});
});

// ---------- Monitor ----------

describe('Monitor', () => {
	const params = (operation, extra = {}) => ({ resource: 'monitor', operation, ...extra });

	test('Create: POST /v1/monitors with the URL and every option mapped', async () => {
		const { out, calls } = await run({
			params: params('create', {
				monitorUrl: ' https://e.com/pricing ',
				monitorOptions: {
					name: 'pricing',
					selector: '.price',
					intervalSeconds: 600,
					webhookEndpointId: 'wh1',
					confirmChecks: 2,
					jsRender: true,
					maxPages: 50,
					includePaths: '/blog/*, /news/*',
					excludePaths: '',
					maxCreditsPerRun: 100,
					scope: 'site',
				},
			}),
			reply: [json(201, { id: 'm1' })],
		});
		assert.deepEqual(req(calls[0]), {
			method: 'POST',
			url: '/v1/monitors',
			body: {
				url: 'https://e.com/pricing',
				name: 'pricing',
				selector: '.price',
				interval_seconds: 600,
				webhook_endpoint_id: 'wh1',
				confirm_checks: 2,
				max_pages: 50,
				max_credits_per_run: 100,
				scope: 'site',
				js_render: true,
				include_paths: ['/blog/*', '/news/*'],
				exclude_paths: [],
			},
			qs: undefined,
		});
		assert.deepEqual(out, [{ json: { id: 'm1' }, pairedItem: { item: 0 } }]);
	});

	test('Create with no options sends only the URL', async () => {
		const { calls } = await run({
			params: params('create', { monitorUrl: 'https://e.com', monitorOptions: {} }),
			reply: [json(201, { id: 'm1' })],
		});
		assert.deepEqual(wire(calls[0]), { url: 'https://e.com' });
	});

	test('Get Many: GET /v1/monitors, one item per monitor, limit applied', async () => {
		const list = json(200, { data: [{ id: 'a' }, { id: 'b' }, { id: 'c' }], limits: {} });
		const some = await run({ params: params('getAll', { returnAll: false, limit: 2 }), reply: [list] });
		assert.deepEqual(req(some.calls[0]), { method: 'GET', url: '/v1/monitors', body: undefined, qs: undefined });
		assert.deepEqual(
			some.out.map((x) => x.json.id),
			['a', 'b'],
		);
		const all = await run({ params: params('getAll', { returnAll: true }), reply: [list] });
		assert.equal(all.out.length, 3);
		const none = await run({ params: params('getAll', { returnAll: true }), reply: [json(200, {})] });
		assert.deepEqual(none.out, []);
	});

	test('Get: GET /v1/monitors/{id}, the id trimmed and URL-encoded', async () => {
		const { out, calls } = await run({
			params: params('get', { monitorId: ' a/b c ' }),
			reply: [json(200, { id: 'a/b c' })],
		});
		assert.deepEqual(req(calls[0]), { method: 'GET', url: '/v1/monitors/a%2Fb%20c', body: undefined, qs: undefined });
		assert.deepEqual(calls[0].headers, {});
		assert.deepEqual(out[0].json, { id: 'a/b c' });
	});

	test('Delete: DELETE /v1/monitors/{id}, a 204 with no body', async () => {
		const { out, calls } = await run({
			params: params('delete', { monitorId: 'm1' }),
			reply: [{ statusCode: 204, headers: {}, body: '' }],
		});
		assert.deepEqual(req(calls[0]), { method: 'DELETE', url: '/v1/monitors/m1', body: undefined, qs: undefined });
		assert.deepEqual(out, [{ json: { deleted: true, id: 'm1' }, pairedItem: { item: 0 } }]);
	});

	test(
		'Delete returns the id as given, not URL-encoded',
		async () => {
			const { out } = await run({
				params: params('delete', { monitorId: 'a/b' }),
				reply: [{ statusCode: 204, headers: {}, body: '' }],
			});
			assert.equal(out[0].json.id, 'a/b');
		},
	);

	test('Check Now: POST /v1/monitors/{id}/check with no body', async () => {
		const { out, calls } = await run({
			params: params('check', { monitorId: 'm1' }),
			reply: [json(200, { outcome: 'unchanged' })],
		});
		assert.deepEqual(req(calls[0]), { method: 'POST', url: '/v1/monitors/m1/check', body: undefined, qs: undefined });
		assert.deepEqual(out[0].json, { outcome: 'unchanged' });
	});

	test('Update: PATCH with only the fields that are set', async () => {
		const { calls } = await run({
			params: params('update', { monitorId: 'm1', monitorUpdate: { name: 'n', enabled: false, jsRender: false } }),
			reply: [json(200, { id: 'm1' })],
		});
		assert.deepEqual(req(calls[0]), {
			method: 'PATCH',
			url: '/v1/monitors/m1',
			body: { name: 'n', js_render: false, enabled: false },
			qs: undefined,
		});
	});

	test('Update: an emptied path list clears it', async () => {
		const { calls } = await run({
			params: params('update', { monitorId: 'm1', monitorUpdate: { includePaths: '' } }),
			reply: [json(200, { id: 'm1' })],
		});
		assert.deepEqual(wire(calls[0]), { include_paths: [] });
	});

	test('Update with no fields is a NodeOperationError and sends nothing', async () => {
		const { error, calls } = await runError({ params: params('update', { monitorId: 'm1', monitorUpdate: {} }) });
		assert.ok(error instanceof NodeOperationError);
		assert.equal(error.message, 'Add at least one Update Field');
		assert.equal(calls.length, 0);
	});

	test(
		'Update: an emptied Webhook Endpoint ID detaches the endpoint (null)',
		async () => {
			const { calls } = await run({
				params: params('update', { monitorId: 'm1', monitorUpdate: { webhookEndpointId: '' } }),
				reply: [json(200, { id: 'm1' })],
			});
			assert.deepEqual(wire(calls[0]), { webhook_endpoint_id: null });
		},
	);

	test('Get Changes: GET /v1/monitors/{id}/changes with the limit', async () => {
		const { out, calls } = await run({
			params: params('changes', { monitorId: 'm1', returnAll: false, limit: 20, changeOptions: {} }),
			reply: [json(200, { data: [{ id: 'e1' }, { id: 'e2' }], next_cursor: 'c1' })],
		});
		assert.equal(calls.length, 1);
		assert.deepEqual(req(calls[0]), { method: 'GET', url: '/v1/monitors/m1/changes', body: undefined, qs: { limit: 20 } });
		assert.deepEqual(
			out.map((x) => x.json.id),
			['e1', 'e2'],
		);
	});

	test('Get Changes: Return All follows next_cursor in pages of 100', async () => {
		const { out, calls } = await run({
			params: params('changes', { monitorId: 'm1', returnAll: true, changeOptions: {} }),
			reply: [json(200, { data: [{ id: 'e1' }], next_cursor: 'c1' }), json(200, { data: [{ id: 'e2' }] })],
		});
		assert.deepEqual(
			calls.map((c) => c.qs),
			[{ limit: 100 }, { limit: 100, cursor: 'c1' }],
		);
		assert.equal(out.length, 2);
	});

	test('Get Changes: an Event ID is one request with event_id and never a cursor', async () => {
		const { calls } = await run({
			params: params('changes', { monitorId: 'm1', returnAll: true, changeOptions: { eventId: 'ev1' } }),
			reply: [json(200, { data: [{ id: 'ev1' }], next_cursor: 'c1' })],
		});
		assert.equal(calls.length, 1);
		assert.deepEqual(calls[0].qs, { limit: 100, event_id: 'ev1' });
	});

	test('a 404 is a NodeApiError', async () => {
		const { error } = await runError({
			params: params('get', { monitorId: 'nope' }),
			reply: [problem(404, 'ERR::NOT_FOUND', 'no such monitor')],
		});
		assert.ok(error instanceof NodeApiError);
		assert.equal(error.httpCode, '404');
	});
});

// ---------- Webhook ----------

describe('Webhook', () => {
	const params = (operation, extra = {}) => ({ resource: 'webhook', operation, ...extra });

	test('Create: POST /v1/webhooks with url, name, events and format', async () => {
		const created = { id: 'wh1', secret: 'whsec_x', url: 'https://h.example/x' };
		const { out, calls } = await run({
			params: params('create', {
				webhookUrl: ' https://h.example/x ',
				webhookOptions: { name: 'n', events: ['batch.failed'], format: 'slack' },
			}),
			reply: [json(201, created)],
		});
		assert.deepEqual(req(calls[0]), {
			method: 'POST',
			url: '/v1/webhooks',
			body: { url: 'https://h.example/x', name: 'n', events: ['batch.failed'], format: 'slack' },
			qs: undefined,
		});
		assert.deepEqual(out[0].json, created);
	});

	test('Create with no options (or no events) sends only the URL', async () => {
		const { calls } = await run({
			params: params('create', { webhookUrl: 'https://h.example/x', webhookOptions: { events: [] } }),
			reply: [json(201, { id: 'wh1' })],
		});
		assert.deepEqual(wire(calls[0]), { url: 'https://h.example/x' });
	});

	test('Get Many: GET /v1/webhooks, one item per endpoint', async () => {
		const { out, calls } = await run({
			params: params('getAll'),
			reply: [json(200, { data: [{ id: 'a' }, { id: 'b' }] })],
		});
		assert.deepEqual(req(calls[0]), { method: 'GET', url: '/v1/webhooks', body: undefined, qs: undefined });
		assert.deepEqual(
			out.map((x) => x.json.id),
			['a', 'b'],
		);
	});

	test('Delete: DELETE /v1/webhooks/{id}', async () => {
		const { out, calls } = await run({
			params: params('delete', { webhookId: ' wh1 ' }),
			reply: [{ statusCode: 204, headers: {}, body: '' }],
		});
		assert.deepEqual(req(calls[0]), { method: 'DELETE', url: '/v1/webhooks/wh1', body: undefined, qs: undefined });
		assert.deepEqual(out[0].json, { deleted: true, id: 'wh1' });
	});

	test('Send Test: POST /v1/webhooks/{id}/test with no body, returns the delivery id', async () => {
		const { out, calls } = await run({
			params: params('test', { webhookId: 'wh1' }),
			reply: [json(202, { delivery_id: 'd1' })],
		});
		assert.deepEqual(req(calls[0]), { method: 'POST', url: '/v1/webhooks/wh1/test', body: undefined, qs: undefined });
		assert.deepEqual(out[0].json, { delivery_id: 'd1' });
	});

	test('a 409 (endpoint limit) is a NodeApiError; Continue On Fail returns it as an item', async () => {
		const reply = () => [problem(409, 'ERR::CONFLICT', 'The organization already has 20 endpoints')];
		const p = params('create', { webhookUrl: 'https://h.example/x', webhookOptions: {} });
		const { error } = await runError({ params: p, reply: reply() });
		assert.ok(error instanceof NodeApiError);
		assert.equal(error.httpCode, '409');
		const { out } = await run({ params: p, reply: reply(), continueOnFail: true });
		assert.equal(out[0].json.error, 'ERR::CONFLICT: The organization already has 20 endpoints');
	});
});
