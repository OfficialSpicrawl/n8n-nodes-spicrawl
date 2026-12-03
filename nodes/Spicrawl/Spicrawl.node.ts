import type {
	IExecuteFunctions,
	INodeExecutionData,
	INodeType,
	INodeTypeDescription,
} from 'n8n-workflow';
import { NodeConnectionTypes } from 'n8n-workflow';

import { batchScrape, scrapeUrl, toNodeError } from './execute';
import { properties } from './properties';
import { runResource } from './resources';

export class Spicrawl implements INodeType {
	description: INodeTypeDescription = {
		displayName: 'Spicrawl',
		name: 'spicrawl',
		icon: { light: 'file:../../icons/spicrawl.svg', dark: 'file:../../icons/spicrawl.dark.svg' },
		group: ['input'],
		version: 1,
		subtitle: '={{$parameter["resource"] && $parameter["resource"] !== "page" ? $parameter["resource"] + ": " + $parameter["operation"] : $parameter["operation"] === "batch" ? "Batch Scrape" : "Scrape URL"}}',
		description:
			'Scrape websites to Markdown, HTML or JSON, batch-scrape URLs, search jobs, read brand assets, monitor pages for changes, manage webhooks',
		defaults: {
			name: 'Spicrawl',
		},
		usableAsTool: true,
		inputs: [NodeConnectionTypes.Main],
		outputs: [NodeConnectionTypes.Main],
		credentials: [
			{
				name: 'spicrawlApi',
				required: true,
			},
		],
		properties,
	};

	async execute(this: IExecuteFunctions): Promise<INodeExecutionData[][]> {
		// Workflows saved before resources existed have no `resource`: they are Page.
		const resource = this.getNodeParameter('resource', 0, 'page') as string;
		const op = this.getNodeParameter('operation', 0) as string;
		const batch = resource === 'page' && op === 'batch';
		const out: INodeExecutionData[] = [];
		// Batch Scrape is one job for all input items, so it runs once, not per item.
		const indexes = batch ? [0] : this.getInputData().map((_, i) => i);

		for (const i of indexes) {
			try {
				if (resource !== 'page') out.push(...(await runResource(this, resource, op, i)));
				else out.push(...(batch ? await batchScrape(this) : [await scrapeUrl(this, i)]));
			} catch (error) {
				if (!this.continueOnFail()) throw toNodeError(this, error, i);
				out.push({ json: { error: (error as Error).message }, pairedItem: { item: i } });
			}
		}
		return [out];
	}
}
