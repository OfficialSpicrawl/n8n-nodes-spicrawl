// Unit tests for the Spicrawl Trigger: webhook registration (checkExists / create / delete) and the
// receiver (signature, ping, dedupe), against hand-written fakes of IHookFunctions / IWebhookFunctions.
// Usage: npm run build && npm test
const path = require('path');
const crypto = require('crypto');
const assert = require('assert/strict');
const { describe, test } = require('node:test');
const { NodeApiError, NodeOperationError } = require('n8n-workflow');

const PROJ = path.join(__dirname, '..');
const { SpicrawlTrigger, verifySignature } = require(
	path.join(PROJ, 'dist/nodes/SpicrawlTrigger/SpicrawlTrigger.node.js'),
);
const API = 'https://api.spicrawl.com';
const HOOK_URL = 'https://n8n.example.com/webhook/abc/webhook';
const SECRET = 'whsec_test_secret';

const res = (statusCode, body) => ({ statusCode, body, headers: {} });
const problem = (statusCode, code, detail) => res(statusCode, { code, title: 'x', detail });

// ---------- IHookFunctions fake ----------

function hookCtx({ params = {}, staticData = {}, reply = [], workflow = { id: 'w1', name: 'My flow' } }) {
	const calls = [];
	const queue = [...reply];
	const ctx = {
		getNode: () => ({ name: 'Spicrawl Trigger', type: 'n8n-nodes-spicrawl.spicrawlTrigger', typeVersion: 1 }),
		getNodeParameter(name, fallback) {
			if (!(name in params)) {
				if (arguments.length >= 2) return fallback;
				throw new Error(`Could not get parameter "${name}"`);
			}
			return params[name];
		},
		getWorkflowStaticData: (type) => {
			assert.equal(type, 'node');
			return staticData;
		},
		getNodeWebhookUrl: (name) => {
			assert.equal(name, 'default');
			return HOOK_URL;
		},
		getWorkflow: () => workflow,
		helpers: {
			async httpRequestWithAuthentication(credType, o) {
				assert.equal(credType, 'spicrawlApi');
				assert.equal(this, ctx);
				assert.equal(o.json, true);
				assert.equal(o.ignoreHttpStatusErrors, true);
				calls.push({ method: o.method, path: o.url.replace(API, ''), body: o.body });
				const r = queue.shift();
				if (!r) throw new Error(`unexpected request ${o.method} ${o.url}`);
				return r;
			},
		},
	};
	return { ctx, calls, staticData };
}

const methods = new SpicrawlTrigger().webhookMethods.default;
const rejects = (p) =>
	p.then(
		() => assert.fail('expected an error'),
		(e) => e,
	);

describe('checkExists', () => {
	test('nothing stored: false, no request', async () => {
		const { ctx, calls } = hookCtx({});
		assert.equal(await methods.checkExists.call(ctx), false);
		assert.equal(calls.length, 0);
	});

	test('stored endpoint with this URL: true, kept', async () => {
		const staticData = { endpointId: 'wh1', secret: SECRET, seen: ['a'] };
		const { ctx, calls } = hookCtx({ staticData, reply: [res(200, { id: 'wh1', url: HOOK_URL })] });
		assert.equal(await methods.checkExists.call(ctx), true);
		assert.deepEqual(calls, [{ method: 'GET', path: '/v1/webhooks/wh1', body: undefined }]);
		assert.deepEqual(staticData, { endpointId: 'wh1', secret: SECRET, seen: ['a'] });
	});

	test('stored endpoint gone (404): clears it, false, no delete', async () => {
		const staticData = { endpointId: 'wh1', secret: SECRET };
		const { ctx, calls } = hookCtx({ staticData, reply: [problem(404, 'ERR::NOT_FOUND', 'gone')] });
		assert.equal(await methods.checkExists.call(ctx), false);
		assert.equal(calls.length, 1);
		assert.equal(staticData.endpointId, undefined);
		assert.equal(staticData.secret, undefined);
	});

	test('stored endpoint for another URL: deletes it, clears it, false', async () => {
		const staticData = { endpointId: 'wh1', secret: SECRET };
		const { ctx, calls } = hookCtx({
			staticData,
			reply: [res(200, { id: 'wh1', url: 'https://n8n.example.com/webhook-test/abc/webhook' }), res(204, '')],
		});
		assert.equal(await methods.checkExists.call(ctx), false);
		assert.deepEqual(
			calls.map((c) => `${c.method} ${c.path}`),
			['GET /v1/webhooks/wh1', 'DELETE /v1/webhooks/wh1'],
		);
		assert.equal(staticData.endpointId, undefined);
		assert.equal(staticData.secret, undefined);
	});

	test('an API error (500, 401) throws a NodeApiError and keeps what is stored', async () => {
		for (const r of [problem(500, 'ERR::INTERNAL', 'boom'), problem(401, 'ERR::AUTH::INVALID_KEY', 'bad key')]) {
			const staticData = { endpointId: 'wh1', secret: SECRET };
			const { ctx } = hookCtx({ staticData, reply: [r] });
			const e = await rejects(methods.checkExists.call(ctx));
			assert.ok(e instanceof NodeApiError);
			assert.equal(e.httpCode, String(r.statusCode));
			assert.equal(staticData.endpointId, 'wh1');
		}
	});
});

describe('create', () => {
	const endpoint = res(201, { id: 'wh1', secret: SECRET, url: HOOK_URL });

	test('registers the webhook URL for the events, stores id and secret, no monitor PATCH', async () => {
		const staticData = {};
		const { ctx, calls } = hookCtx({
			params: { events: ['batch.completed', 'monitor.changed'], monitorId: '' },
			staticData,
			reply: [endpoint],
		});
		assert.equal(await methods.create.call(ctx), true);
		assert.deepEqual(calls, [
			{
				method: 'POST',
				path: '/v1/webhooks',
				body: { url: HOOK_URL, name: 'n8n: My flow', events: ['batch.completed', 'monitor.changed'] },
			},
		]);
		assert.deepEqual(staticData, { endpointId: 'wh1', secret: SECRET, seen: [] });
	});

	test('the name falls back to the workflow id and is cut to 100 characters', async () => {
		const a = hookCtx({ params: { events: ['batch.failed'] }, workflow: { id: 'w9' }, reply: [endpoint] });
		await methods.create.call(a.ctx);
		assert.equal(a.calls[0].body.name, 'n8n: w9');
		const b = hookCtx({ params: { events: ['batch.failed'] }, workflow: { id: 'w9', name: 'x'.repeat(200) }, reply: [endpoint] });
		await methods.create.call(b.ctx);
		assert.equal(b.calls[0].body.name.length, 100);
	});

	test('a Monitor ID is attached with PATCH webhook_endpoint_id', async () => {
		const staticData = {};
		const { ctx, calls } = hookCtx({
			params: { events: ['monitor.changed'], monitorId: ' m 1 ' },
			staticData,
			reply: [endpoint, res(200, { id: 'm 1' })],
		});
		assert.equal(await methods.create.call(ctx), true);
		assert.deepEqual(calls[1], { method: 'PATCH', path: '/v1/monitors/m%201', body: { webhook_endpoint_id: 'wh1' } });
		assert.equal(staticData.endpointId, 'wh1');
	});

	test('the PATCH fails: deletes the new endpoint, rethrows, stores nothing', async () => {
		const staticData = {};
		const { ctx, calls } = hookCtx({
			params: { events: ['batch.completed'], monitorId: 'm1' },
			staticData,
			reply: [endpoint, problem(400, 'ERR::REQUEST::INVALID_PARAMETER', 'endpoint not subscribed to monitor events'), res(204, '')],
		});
		const e = await rejects(methods.create.call(ctx));
		assert.ok(e instanceof NodeApiError);
		assert.equal(e.message, 'ERR::REQUEST::INVALID_PARAMETER: endpoint not subscribed to monitor events');
		assert.deepEqual(
			calls.map((c) => `${c.method} ${c.path}`),
			['POST /v1/webhooks', 'PATCH /v1/monitors/m1', 'DELETE /v1/webhooks/wh1'],
		);
		assert.deepEqual(staticData, {});
	});

	test('the PATCH 404s (unknown monitor): treated as success, nothing rolled back', async () => {
		// call() lets 404 through as a status; the PATCH has no check, so this documents current behaviour.
		const staticData = {};
		const { ctx, calls } = hookCtx({
			params: { events: ['monitor.changed'], monitorId: 'nope' },
			staticData,
			reply: [endpoint, problem(404, 'ERR::NOT_FOUND', 'no such monitor')],
		});
		assert.equal(await methods.create.call(ctx), true);
		assert.equal(calls.length, 2);
		assert.equal(staticData.endpointId, 'wh1');
	});

	test(
		'an unknown Monitor ID fails activation and removes the endpoint',
		async () => {
			const staticData = {};
			const { ctx, calls } = hookCtx({
				params: { events: ['monitor.changed'], monitorId: 'nope' },
				staticData,
				reply: [endpoint, problem(404, 'ERR::NOT_FOUND', 'no such monitor'), res(204, '')],
			});
			await rejects(methods.create.call(ctx));
			assert.equal(calls[2].method, 'DELETE');
		},
	);

	test(
		'when the PATCH and the cleanup DELETE both fail, the PATCH error is the one thrown',
		async () => {
			const { ctx } = hookCtx({
				params: { events: ['monitor.changed'], monitorId: 'm1' },
				reply: [endpoint, problem(400, 'ERR::REQUEST::INVALID_PARAMETER', 'patch'), problem(500, 'ERR::INTERNAL', 'delete')],
			});
			const e = await rejects(methods.create.call(ctx));
			assert.match(e.message, /patch/);
		},
	);

	test('no events: NodeOperationError, no request', async () => {
		const { ctx, calls } = hookCtx({ params: { events: [] } });
		const e = await rejects(methods.create.call(ctx));
		assert.ok(e instanceof NodeOperationError);
		assert.equal(e.message, 'Select at least one event');
		assert.equal(calls.length, 0);
	});

	test('registration refused (409): NodeApiError, nothing stored', async () => {
		const staticData = {};
		const { ctx } = hookCtx({
			params: { events: ['batch.completed'] },
			staticData,
			reply: [problem(409, 'ERR::CONFLICT', 'The organization already has 20 endpoints')],
		});
		const e = await rejects(methods.create.call(ctx));
		assert.ok(e instanceof NodeApiError);
		assert.equal(e.httpCode, '409');
		assert.deepEqual(staticData, {});
	});
});

describe('delete', () => {
	test('deletes the stored endpoint and clears id, secret and seen', async () => {
		const staticData = { endpointId: 'wh1', secret: SECRET, seen: ['a'] };
		const { ctx, calls } = hookCtx({ staticData, reply: [res(204, '')] });
		assert.equal(await methods.delete.call(ctx), true);
		assert.deepEqual(calls, [{ method: 'DELETE', path: '/v1/webhooks/wh1', body: undefined }]);
		assert.deepEqual(staticData, {});
	});

	test('already gone (404): still true and cleared', async () => {
		const staticData = { endpointId: 'wh1', secret: SECRET };
		const { ctx } = hookCtx({ staticData, reply: [problem(404, 'ERR::NOT_FOUND', 'gone')] });
		assert.equal(await methods.delete.call(ctx), true);
		assert.deepEqual(staticData, {});
	});

	test('nothing stored: true, no request', async () => {
		const { ctx, calls } = hookCtx({});
		assert.equal(await methods.delete.call(ctx), true);
		assert.equal(calls.length, 0);
	});

	test('a 500 throws and keeps the stored id', async () => {
		const staticData = { endpointId: 'wh1', secret: SECRET };
		const { ctx } = hookCtx({ staticData, reply: [problem(500, 'ERR::INTERNAL', 'boom')] });
		const e = await rejects(methods.delete.call(ctx));
		assert.ok(e instanceof NodeApiError);
		assert.equal(staticData.endpointId, 'wh1');
	});
});

// ---------- receiver ----------

const now = () => Math.floor(Date.now() / 1000);
// Signed independently of the node, straight from the webhooks guide.
const sign = (raw, { secret = SECRET, t = now(), kid = 1 } = {}) =>
	`t=${t},v1=${crypto.createHmac('sha256', secret).update(`${t}.`).update(raw).digest('hex')},kid=${kid}`;

function webhookCtx({ body, raw = body === undefined ? undefined : Buffer.from(JSON.stringify(body)), headers = {}, staticData = { secret: SECRET, seen: [] } }) {
	const response = { code: undefined, ended: false };
	const ctx = {
		getRequestObject: () => ({ rawBody: raw, body }),
		getResponseObject: () => ({
			status(code) {
				response.code = code;
				return this;
			},
			end() {
				response.ended = true;
				return this;
			},
		}),
		getWorkflowStaticData: () => staticData,
		getHeaderData: () => headers,
		getBodyData: () => body,
		helpers: { returnJsonArray: (d) => (Array.isArray(d) ? d : [d]).map((json) => ({ json })) },
	};
	return { ctx, response, staticData };
}

const receive = (opts) => {
	const w = webhookCtx(opts);
	return new SpicrawlTrigger().webhook.call(w.ctx).then((out) => ({ out, ...w }));
};
const signed = (body, signOpts, staticData) => {
	const raw = Buffer.from(JSON.stringify(body));
	return receive({ body, raw, headers: { 'x-spicrawl-signature': sign(raw, signOpts) }, staticData });
};
const event = (id = 'd1', type = 'batch.completed') => ({ id, type, created: now(), data: { id: 'JOB1', status: 'completed' } });

const assertRefused = ({ out, response }, code = 401) => {
	assert.deepEqual(out, { noWebhookResponse: true });
	assert.equal(response.code, code);
	assert.ok(response.ended);
};

describe('webhook()', () => {
	test('a valid signature emits the event and records its id', async () => {
		const ev = event();
		const r = await signed(ev);
		assert.deepEqual(r.out, { workflowData: [[{ json: ev }]] });
		assert.equal(r.response.code, undefined, 'n8n answers 200 itself (responseMode onReceived)');
		assert.deepEqual(r.staticData.seen, ['d1']);
	});

	test('a body with non-ASCII bytes verifies against the raw bytes', async () => {
		const r = await signed({ ...event(), data: { name: 'Zürich – 東京' } });
		assert.ok(r.out.workflowData);
	});

	test('any kid is accepted (the secret is the one stored)', async () => {
		const r = await signed(event(), { kid: 7 });
		assert.ok(r.out.workflowData);
	});

	test('wrong secret: 401, no emit', async () => {
		const r = await signed(event(), { secret: 'whsec_other' });
		assertRefused(r);
		assert.deepEqual(r.staticData.seen, []);
	});

	test('the key is the whole whsec_ secret: signing without the prefix fails', async () => {
		assertRefused(await signed(event(), { secret: SECRET.slice('whsec_'.length) }));
	});

	test('a tampered body: 401', async () => {
		const ev = event();
		const raw = Buffer.from(JSON.stringify(ev));
		const header = sign(raw);
		const tampered = Buffer.from(JSON.stringify({ ...ev, type: 'batch.failed' }));
		assertRefused(await receive({ body: ev, raw: tampered, headers: { 'x-spicrawl-signature': header } }));
	});

	test('a re-serialised body (not the raw bytes) fails', async () => {
		const ev = event();
		const raw = Buffer.from(JSON.stringify(ev, null, 2));
		const header = sign(raw);
		assertRefused(await receive({ body: ev, headers: { 'x-spicrawl-signature': header } }));
	});

	test('stale or future t (more than 300 s): 401', async () => {
		assertRefused(await signed(event(), { t: now() - 301 }));
		assertRefused(await signed(event(), { t: now() + 301 }));
	});

	test('missing signature header: 401', async () => {
		assertRefused(await receive({ body: event() }));
	});

	test('missing rawBody: 401, even with a valid header', async () => {
		const ev = event();
		const header = sign(Buffer.from(JSON.stringify(ev)));
		assertRefused(await receive({ body: ev, raw: null, headers: { 'x-spicrawl-signature': header } }));
	});

	test('no stored secret: 401', async () => {
		assertRefused(await signed(event(), {}, { seen: [] }));
	});

	test('malformed headers: 401', async () => {
		const ev = event();
		const raw = Buffer.from(JSON.stringify(ev));
		const good = sign(raw);
		const v1 = good.split(',')[1];
		for (const header of [
			v1, // no t
			`t=${now()}`, // no v1
			`t=abc,${v1}`,
			`t=,${v1}`,
			`t=${now()}.5,${v1}`,
			`${good.replace(/v1=[0-9a-f]+/, 'v1=')}`,
			`${good.replace(/v1=([0-9a-f]+)/, (_, h) => `v1=${h.slice(0, -2)}`)}`, // shorter digest
			`${good.replace(/v1=([0-9a-f]+)/, (_, h) => `v1=${h.toUpperCase()}`)}`, // the spec says lowercase hex
		]) {
			assertRefused(await receive({ body: ev, raw, headers: { 'x-spicrawl-signature': header } }));
		}
	});

	test('a signed ping: 200, no emit, not recorded', async () => {
		const r = await signed({
			id: 'p1',
			type: 'ping',
			created: now(),
			data: { event: 'ping', endpoint_id: 'wh1', created_at: '2026-11-25T10:00:00Z' },
		});
		assert.deepEqual(r.out, { noWebhookResponse: true });
		assert.equal(r.response.code, 200);
		assert.deepEqual(r.staticData.seen, []);
	});

	test('an unsigned ping: 401', async () => {
		assertRefused(await receive({ body: { id: 'p1', type: 'ping' } }));
	});

	test('a repeated delivery id: 200, emitted once', async () => {
		const staticData = { secret: SECRET, seen: [] };
		const first = await signed(event('d1'), {}, staticData);
		assert.ok(first.out.workflowData);
		const again = await signed(event('d1'), {}, staticData);
		assert.deepEqual(again.out, { noWebhookResponse: true });
		assert.equal(again.response.code, 200);
		assert.deepEqual(staticData.seen, ['d1']);
		const other = await signed(event('d2'), {}, staticData);
		assert.ok(other.out.workflowData);
	});

	test('works when seen was never initialised (endpoint created before dedupe existed)', async () => {
		const r = await signed(event('d1'), {}, { secret: SECRET });
		assert.ok(r.out.workflowData);
		assert.deepEqual(r.staticData.seen, ['d1']);
	});

	test('the dedupe window keeps the newest 200 ids', async () => {
		const staticData = { secret: SECRET, seen: Array.from({ length: 200 }, (_, n) => `old${n}`) };
		const r = await signed(event('new'), {}, staticData);
		assert.ok(r.out.workflowData);
		assert.equal(staticData.seen.length, 200);
		assert.equal(staticData.seen[0], 'old1');
		assert.equal(staticData.seen[199], 'new');
		// The oldest id has left the window, so a late retry of it is emitted again.
		assert.ok((await signed(event('old0'), {}, staticData)).out.workflowData);
		assert.ok(!(await signed(event('old5'), {}, staticData)).out.workflowData);
	});

	test(
		'two different events without an id are both emitted',
		async () => {
			const staticData = { secret: SECRET, seen: [] };
			assert.ok((await signed({ type: 'batch.completed', data: { id: 'A' } }, {}, staticData)).out.workflowData);
			assert.ok((await signed({ type: 'batch.completed', data: { id: 'B' } }, {}, staticData)).out.workflowData);
		},
	);
});

describe('verifySignature', () => {
	const raw = Buffer.from('{"a":1}');
	const t = 1763370000;

	test('accepts within 300 s either way, refuses past it', () => {
		const header = sign(raw, { t });
		assert.equal(verifySignature(raw, header, SECRET, t), true);
		assert.equal(verifySignature(raw, header, SECRET, t + 300), true);
		assert.equal(verifySignature(raw, header, SECRET, t - 300), true);
		assert.equal(verifySignature(raw, header, SECRET, t + 301), false);
		assert.equal(verifySignature(raw, header, SECRET, t - 301), false);
	});

	test('tolerates spaces around fields and any field order', () => {
		const v1 = sign(raw, { t }).split(',')[1];
		assert.equal(verifySignature(raw, ` kid=1 , ${v1} , t=${t} `, SECRET, t), true);
	});

	test('undefined or empty header: false', () => {
		assert.equal(verifySignature(raw, undefined, SECRET, t), false);
		assert.equal(verifySignature(raw, '', SECRET, t), false);
	});

	test('matches the guide example vector computed here', () => {
		const expected = crypto.createHmac('sha256', SECRET).update(`${t}.{"a":1}`).digest('hex');
		assert.equal(verifySignature(raw, `t=${t},v1=${expected},kid=1`, SECRET, t), true);
	});
});

describe('node description', () => {
	test('the codex names <package>.<node>, as n8n verification requires, and the node is registered', () => {
		const codex = require(path.join(PROJ, 'nodes/SpicrawlTrigger/SpicrawlTrigger.node.json'));
		const pkg = require(path.join(PROJ, 'package.json'));
		assert.equal(codex.node, `${pkg.name}.${new SpicrawlTrigger().description.name}`);
		assert.ok(pkg.n8n.nodes.includes('dist/nodes/SpicrawlTrigger/SpicrawlTrigger.node.js'));
	});

	test('one POST webhook answered on receipt', () => {
		const [hook] = new SpicrawlTrigger().description.webhooks;
		assert.equal(hook.httpMethod, 'POST');
		assert.equal(hook.responseMode, 'onReceived');
	});
});
