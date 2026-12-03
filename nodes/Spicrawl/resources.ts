import type { IDataObject, IExecuteFunctions, INodeExecutionData } from 'n8n-workflow';
import { NodeOperationError } from 'n8n-workflow';

import { api, toText } from './execute';

const parse = (res: { body: string | Buffer }): IDataObject => {
	const text = toText(res.body);
	return text ? (JSON.parse(text) as IDataObject) : {};
};

const split = (v: unknown): string[] =>
	String(v ?? '')
		.split(',')
		.map((s) => s.trim())
		.filter(Boolean);

const items = (rows: IDataObject[], i: number): INodeExecutionData[] =>
	rows.map((json) => ({ json, pairedItem: { item: i } }));

const one = (json: IDataObject, i: number): INodeExecutionData[] => items([json], i);

// ---------- Job: Search ----------

// Only set fields go in the body: the API treats empty arrays and strings as omitted, but a stray
// 0 or false would be a real filter.
function jobBody(o: IDataObject): IDataObject {
	const body: IDataObject = {};
	for (const [from, to] of [
		['title', 'title'],
		['postingId', 'posting_id'],
		['postedWithin', 'posted_within'],
		['firstSeenWithin', 'first_seen_within'],
		['region', 'region'],
		['country', 'country'],
		['language', 'language'],
		['status', 'status'],
	]) {
		if (o[from]) body[to] = o[from];
	}
	for (const [from, to] of [
		['workplace', 'workplace'],
		['platforms', 'platforms'],
		['seniority', 'seniority'],
		['employmentType', 'employment_type'],
	]) {
		if ((o[from] as string[] | undefined)?.length) body[to] = o[from];
	}
	const companies = split(o.companies);
	if (companies.length) body.companies = companies;
	const skills = split(o.skills);
	if (skills.length) body.skills = skills;
	if (o.visaSponsorship !== undefined) body.visa_sponsorship = o.visaSponsorship;
	if (o.salaryMin) {
		body.salary_min = o.salaryMin;
		if (o.salaryCurrency) body.salary_currency = o.salaryCurrency;
	}
	if (o.includeDescription) body.include_description = true;
	if (o.findContacts) body.find_contacts = true;
	return body;
}

async function jobSearch(ctx: IExecuteFunctions, i: number): Promise<INodeExecutionData[]> {
	const all = ctx.getNodeParameter('returnAll', i) as boolean;
	const o = ctx.getNodeParameter('jobOptions', i) as IDataObject;
	const body = jobBody(o);
	// find_contacts allows at most 10 postings per request.
	const page = o.findContacts ? 10 : 50;
	const want = all ? Infinity : (ctx.getNodeParameter('limit', i) as number);

	const out: IDataObject[] = [];
	let cursor: string | undefined;
	do {
		const res = parse(
			await api(ctx, i, 'POST', '/v1/jobs/search', {
				body: { ...body, limit: Math.min(page, want - out.length), cursor },
			}),
		);
		out.push(...((res.jobs as IDataObject[] | undefined) ?? []));
		// Each page is one billed search: stop once Limit is reached.
		cursor = out.length < want ? (res.next_cursor as string | undefined) : undefined;
	} while (cursor);
	return items(out.slice(0, want), i);
}

// ---------- Brand: Get ----------

async function brandGet(ctx: IExecuteFunctions, i: number): Promise<INodeExecutionData[]> {
	const body: IDataObject = { url: (ctx.getNodeParameter('brandUrl', i) as string).trim() };
	const include = ctx.getNodeParameter('include', i) as string[];
	if (include.length) body.include = include;
	const o = ctx.getNodeParameter('brandOptions', i) as IDataObject;
	if (o.pages && Number(o.pages) > 1) body.pages = o.pages;
	return one(parse(await api(ctx, i, 'POST', '/v1/brand', { body })), i);
}

// ---------- Monitor ----------

// Fields the update API accepts null for: an emptied value clears them.
const NULLABLE = ['selector', 'webhook_endpoint_id', 'max_credits_per_run'];

function monitorBody(o: IDataObject, update = false): IDataObject {
	const body: IDataObject = {};
	for (const [from, to] of [
		['name', 'name'],
		['selector', 'selector'],
		['intervalSeconds', 'interval_seconds'],
		['webhookEndpointId', 'webhook_endpoint_id'],
		['confirmChecks', 'confirm_checks'],
		['maxPages', 'max_pages'],
		['maxCreditsPerRun', 'max_credits_per_run'],
		['scope', 'scope'],
	]) {
		const v = o[from];
		if (v === undefined) continue;
		if (v === '' || v === 0) {
			if (update && NULLABLE.includes(to)) body[to] = null;
		} else body[to] = v;
	}
	if (o.jsRender !== undefined) body.js_render = o.jsRender;
	if (o.enabled !== undefined) body.enabled = o.enabled;
	// Update replaces these lists whole, so an emptied field clears them.
	if (o.includePaths !== undefined) body.include_paths = split(o.includePaths);
	if (o.excludePaths !== undefined) body.exclude_paths = split(o.excludePaths);
	return body;
}

async function monitor(ctx: IExecuteFunctions, i: number, op: string): Promise<INodeExecutionData[]> {
	if (op === 'create') {
		const body = {
			url: (ctx.getNodeParameter('monitorUrl', i) as string).trim(),
			...monitorBody(ctx.getNodeParameter('monitorOptions', i) as IDataObject),
		};
		return one(parse(await api(ctx, i, 'POST', '/v1/monitors', { body })), i);
	}
	if (op === 'getAll') {
		const rows = (parse(await api(ctx, i, 'GET', '/v1/monitors')).data as IDataObject[]) ?? [];
		return items(ctx.getNodeParameter('returnAll', i) ? rows : rows.slice(0, ctx.getNodeParameter('limit', i) as number), i);
	}
	const rawId = (ctx.getNodeParameter('monitorId', i) as string).trim();
	const id = encodeURIComponent(rawId);
	if (op === 'get') return one(parse(await api(ctx, i, 'GET', `/v1/monitors/${id}`)), i);
	if (op === 'delete') {
		await api(ctx, i, 'DELETE', `/v1/monitors/${id}`);
		return one({ deleted: true, id: rawId }, i);
	}
	if (op === 'check') return one(parse(await api(ctx, i, 'POST', `/v1/monitors/${id}/check`)), i);
	if (op === 'update') {
		const body = monitorBody(ctx.getNodeParameter('monitorUpdate', i) as IDataObject, true);
		if (!Object.keys(body).length) {
			throw new NodeOperationError(ctx.getNode(), 'Add at least one Update Field', { itemIndex: i });
		}
		return one(parse(await api(ctx, i, 'PATCH', `/v1/monitors/${id}`, { body })), i);
	}
	// changes: newest first, paged by next_cursor
	const all = ctx.getNodeParameter('returnAll', i) as boolean;
	const eventId = (ctx.getNodeParameter('changeOptions', i) as IDataObject).eventId;
	const want = all ? Infinity : (ctx.getNodeParameter('limit', i) as number);
	const out: IDataObject[] = [];
	let cursor: string | undefined;
	do {
		const qs: IDataObject = { limit: Math.min(100, want - out.length) };
		if (eventId) qs.event_id = eventId;
		else if (cursor) qs.cursor = cursor;
		const res = parse(await api(ctx, i, 'GET', `/v1/monitors/${id}/changes`, { qs }));
		out.push(...((res.data as IDataObject[] | undefined) ?? []));
		cursor = all && !eventId ? (res.next_cursor as string | undefined) : undefined;
	} while (cursor);
	return items(out, i);
}

// ---------- Webhook ----------

async function webhook(ctx: IExecuteFunctions, i: number, op: string): Promise<INodeExecutionData[]> {
	if (op === 'create') {
		const o = ctx.getNodeParameter('webhookOptions', i) as IDataObject;
		const body: IDataObject = { url: (ctx.getNodeParameter('webhookUrl', i) as string).trim() };
		if (o.name) body.name = o.name;
		if ((o.events as string[] | undefined)?.length) body.events = o.events;
		if (o.format) body.format = o.format;
		return one(parse(await api(ctx, i, 'POST', '/v1/webhooks', { body })), i);
	}
	if (op === 'getAll') {
		const rows = (parse(await api(ctx, i, 'GET', '/v1/webhooks')).data as IDataObject[]) ?? [];
		return items(rows, i);
	}
	const rawId = (ctx.getNodeParameter('webhookId', i) as string).trim();
	const id = encodeURIComponent(rawId);
	if (op === 'delete') {
		await api(ctx, i, 'DELETE', `/v1/webhooks/${id}`);
		return one({ deleted: true, id: rawId }, i);
	}
	return one(parse(await api(ctx, i, 'POST', `/v1/webhooks/${id}/test`)), i);
}

export async function runResource(
	ctx: IExecuteFunctions,
	resource: string,
	op: string,
	i: number,
): Promise<INodeExecutionData[]> {
	if (resource === 'job') return jobSearch(ctx, i);
	if (resource === 'brand') return brandGet(ctx, i);
	if (resource === 'monitor') return monitor(ctx, i, op);
	return webhook(ctx, i, op);
}
