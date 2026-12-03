import { createHmac, timingSafeEqual } from 'node:crypto';

import type {
	IDataObject,
	IHookFunctions,
	INodeType,
	INodeTypeDescription,
	IWebhookFunctions,
	IWebhookResponseData,
	JsonObject,
} from 'n8n-workflow';
import { NodeApiError, NodeConnectionTypes, NodeOperationError } from 'n8n-workflow';

const API = 'https://api.spicrawl.com';
const TOLERANCE_SECONDS = 300;
const SEEN_MAX = 200;

async function call(
	ctx: IHookFunctions,
	method: 'GET' | 'POST' | 'PATCH' | 'DELETE',
	path: string,
	body?: IDataObject,
): Promise<{ status: number; json: IDataObject }> {
	const res = (await ctx.helpers.httpRequestWithAuthentication.call(ctx, 'spicrawlApi', {
		method,
		url: `${API}${path}`,
		body,
		json: true,
		returnFullResponse: true,
		ignoreHttpStatusErrors: true,
	})) as { statusCode: number; body: unknown };
	const json = (typeof res.body === 'object' && res.body !== null ? res.body : {}) as IDataObject;
	if (res.statusCode >= 400 && res.statusCode !== 404) {
		throw new NodeApiError(ctx.getNode(), json as JsonObject, {
			message: `${String(json.code ?? 'Spicrawl error')}: ${String(json.detail ?? json.title ?? 'Request failed')}`,
			httpCode: String(res.statusCode),
		});
	}
	return { status: res.statusCode, json };
}

// The signed string is "<t>." + the raw body, HMAC-SHA256 with the whole `whsec_...` secret, hex.
export function verifySignature(
	raw: Buffer,
	header: string | undefined,
	secret: string,
	now = Math.floor(Date.now() / 1000),
): boolean {
	const fields = Object.fromEntries(
		String(header ?? '')
			.split(',')
			.map((part) => part.trim().split('=', 2))
			.filter(([k, v]) => k && v !== undefined),
	);
	const t = Number(fields.t);
	const v1 = fields.v1;
	if (!Number.isInteger(t) || !v1 || Math.abs(now - t) > TOLERANCE_SECONDS) return false;
	const expected = Buffer.from(
		createHmac('sha256', secret).update(`${t}.`).update(raw).digest('hex'),
		'utf8',
	);
	const given = Buffer.from(v1, 'utf8');
	return expected.length === given.length && timingSafeEqual(expected, given);
}

export class SpicrawlTrigger implements INodeType {
	description: INodeTypeDescription = {
		displayName: 'Spicrawl Trigger',
		name: 'spicrawlTrigger',
		icon: { light: 'file:../../icons/spicrawl.svg', dark: 'file:../../icons/spicrawl.dark.svg' },
		group: ['trigger'],
		version: 1,
		subtitle: '={{$parameter["events"].join(", ")}}',
		description: 'Starts a workflow when a Spicrawl batch job finishes or a monitored page changes',
		defaults: {
			name: 'Spicrawl Trigger',
		},
		inputs: [],
		outputs: [NodeConnectionTypes.Main],
		credentials: [
			{
				name: 'spicrawlApi',
				required: true,
			},
		],
		webhooks: [
			{
				name: 'default',
				httpMethod: 'POST',
				responseMode: 'onReceived',
				path: 'webhook',
			},
		],
		properties: [
			{
				displayName:
					'Needs an API key with the webhooks scope (and monitors, to attach a monitor). n8n must be reachable over HTTPS from the internet.',
				name: 'notice',
				type: 'notice',
				default: '',
			},
			{
				displayName: 'Events',
				name: 'events',
				type: 'multiOptions',
				required: true,
				options: [
					{ name: 'Batch Completed', value: 'batch.completed' },
					{ name: 'Batch Failed', value: 'batch.failed' },
					{ name: 'Monitor Changed', value: 'monitor.changed' },
					{ name: 'Monitor Failed', value: 'monitor.failed' },
				],
				default: ['batch.completed', 'batch.failed'],
				description: 'The events that start the workflow',
			},
			{
				displayName: 'Monitor ID',
				name: 'monitorId',
				type: 'string',
				default: '',
				description:
					'Optional. A monitor to notify this workflow: its webhook endpoint is set to the one this trigger registers. Needs Monitor Changed or Monitor Failed in Events.',
			},
		],
	};

	webhookMethods = {
		default: {
			async checkExists(this: IHookFunctions): Promise<boolean> {
				const data = this.getWorkflowStaticData('node');
				if (!data.endpointId) return false;
				const { status, json } = await call(this, 'GET', `/v1/webhooks/${String(data.endpointId)}`);
				if (status === 404) {
					delete data.endpointId;
					delete data.secret;
					return false;
				}
				if (json.url === this.getNodeWebhookUrl('default')) return true;
				// Registered for another URL (test and production URLs differ): drop it, create anew.
				await call(this, 'DELETE', `/v1/webhooks/${String(data.endpointId)}`);
				delete data.endpointId;
				delete data.secret;
				return false;
			},

			async create(this: IHookFunctions): Promise<boolean> {
				const events = this.getNodeParameter('events') as string[];
				const monitorId = (this.getNodeParameter('monitorId', '') as string).trim();
				if (!events.length) {
					throw new NodeOperationError(this.getNode(), 'Select at least one event');
				}
				const { json: endpoint } = await call(this, 'POST', '/v1/webhooks', {
					url: this.getNodeWebhookUrl('default') as string,
					name: `n8n: ${this.getWorkflow().name ?? this.getWorkflow().id ?? 'workflow'}`.slice(0, 100),
					events,
				});
				if (monitorId) {
					let failure: unknown;
					try {
						const { status } = await call(this, 'PATCH', `/v1/monitors/${encodeURIComponent(monitorId)}`, {
							webhook_endpoint_id: endpoint.id,
						});
						if (status === 404) {
							failure = new NodeOperationError(this.getNode(), `Monitor not found: ${monitorId}`, {
								description: 'Check the Monitor ID, or leave it empty.',
							});
						}
					} catch (error) {
						failure = error;
					}
					if (failure) {
						// Do not leave an orphaned endpoint behind; a failed cleanup must not hide the real error.
						await call(this, 'DELETE', `/v1/webhooks/${String(endpoint.id)}`).catch(() => undefined);
						throw failure;
					}
				}
				const data = this.getWorkflowStaticData('node');
				data.endpointId = endpoint.id;
				data.secret = endpoint.secret;
				data.seen = [];
				return true;
			},

			async delete(this: IHookFunctions): Promise<boolean> {
				const data = this.getWorkflowStaticData('node');
				if (data.endpointId) {
					// The API clears the monitor's webhook_endpoint_id when its endpoint goes.
					await call(this, 'DELETE', `/v1/webhooks/${String(data.endpointId)}`);
				}
				delete data.endpointId;
				delete data.secret;
				delete data.seen;
				return true;
			},
		},
	};

	async webhook(this: IWebhookFunctions): Promise<IWebhookResponseData> {
		const req = this.getRequestObject();
		const res = this.getResponseObject();
		const data = this.getWorkflowStaticData('node');
		const raw = (req as unknown as { rawBody?: Buffer }).rawBody;
		const header = this.getHeaderData()['x-spicrawl-signature'] as string | undefined;

		if (!raw || !data.secret || !verifySignature(raw, header, String(data.secret))) {
			res.status(401).end();
			return { noWebhookResponse: true };
		}

		const event = this.getBodyData() as IDataObject;
		if (event.type === 'ping') {
			res.status(200).end();
			return { noWebhookResponse: true };
		}

		// The delivery id is the same on every retry: drop repeats.
		if (event.id) {
			const seen = (data.seen as string[] | undefined) ?? [];
			if (seen.includes(String(event.id))) {
				res.status(200).end();
				return { noWebhookResponse: true };
			}
			data.seen = [...seen, String(event.id)].slice(-SEEN_MAX);
		}

		return { workflowData: [this.helpers.returnJsonArray(event)] };
	}
}
