import type { INodeProperties } from 'n8n-workflow';

const on = (resource: string, ...operation: string[]) => ({
	show: { resource: [resource], ...(operation.length ? { operation } : {}) },
});

const multi = (
	displayName: string,
	name: string,
	values: string[],
	description: string,
): INodeProperties => ({
	displayName,
	name,
	type: 'multiOptions',
	options: values.map((v) => ({ name: v.replace(/_/g, ' ').replace(/^./, (c) => c.toUpperCase()), value: v })),
	default: [],
	description,
});

const csv = (displayName: string, name: string, description: string): INodeProperties => ({
	displayName,
	name,
	type: 'string',
	default: '',
	description,
});

const returnAll = (resource: string, ...operation: string[]): INodeProperties => ({
	displayName: 'Return All',
	name: 'returnAll',
	type: 'boolean',
	displayOptions: on(resource, ...operation),
	default: false,
	description: 'Whether to return all results or only up to a given limit',
});

const limit = (resource: string, max: number, def: number, ...operation: string[]): INodeProperties => ({
	displayName: 'Limit',
	name: 'limit',
	type: 'number',
	typeOptions: { minValue: 1, maxValue: max },
	displayOptions: { show: { ...on(resource, ...operation).show, returnAll: [false] } },
	default: def,
	description: 'Max number of results to return',
});

const id = (displayName: string, name: string, resource: string, ...operation: string[]): INodeProperties => ({
	displayName,
	name,
	type: 'string',
	required: true,
	displayOptions: on(resource, ...operation),
	default: '',
	description: 'The ID returned when it was created',
});

const monitorFields = (update: boolean): INodeProperties[] => [
	{ displayName: 'Name', name: 'name', type: 'string', default: '', description: 'At most 100 characters' },
	{
		displayName: 'CSS Selector',
		name: 'selector',
		type: 'string',
		default: '',
		description: 'Watch only the text of the elements this matches. Leave empty to watch the main content.',
	},
	{
		displayName: 'Check Interval (Seconds)',
		name: 'intervalSeconds',
		type: 'number',
		typeOptions: { minValue: 60 },
		default: 3600,
		description: 'How often to check, at least your plan minimum',
	},
	{
		displayName: 'Webhook Endpoint ID',
		name: 'webhookEndpointId',
		type: 'string',
		default: '',
		description:
			'ID of a webhook endpoint subscribed to monitor.changed or monitor.failed, to be notified of changes',
	},
	{
		displayName: 'Confirm Checks',
		name: 'confirmChecks',
		type: 'number',
		typeOptions: { minValue: 1, maxValue: 10 },
		default: 1,
		description: 'How many checks in a row must see the new version before it counts as a change',
	},
	{
		displayName: 'JavaScript Rendering',
		name: 'jsRender',
		type: 'boolean',
		default: false,
		description: 'Whether to render the page with JavaScript (costs more credits per check)',
	},
	{
		displayName: 'Max Pages',
		name: 'maxPages',
		type: 'number',
		typeOptions: { minValue: 1 },
		default: 25,
		description: 'Site monitors only: the most pages one run tracks (capped by your plan)',
	},
	csv('Include Paths', 'includePaths', 'Site monitors only: comma-separated path patterns a page must match, such as /blog/*'),
	csv('Exclude Paths', 'excludePaths', 'Site monitors only: comma-separated path patterns that drop a page'),
	{
		displayName: 'Max Credits per Run',
		name: 'maxCreditsPerRun',
		type: 'number',
		typeOptions: { minValue: 1 },
		default: 500,
		description: 'Site monitors only: cap on the credits one run may spend',
	},
	...(update
		? [
				{
					displayName: 'Enabled',
					name: 'enabled',
					type: 'boolean',
					default: true,
					description: 'Whether the monitor checks. Turning it on again clears its failure count.',
				} as INodeProperties,
			]
		: [
				{
					displayName: 'Scope',
					name: 'scope',
					type: 'options',
					options: [
						{ name: 'Page', value: 'page' },
						{ name: 'Site', value: 'site' },
					],
					default: 'page',
					description: 'Watch one page, or every page of the site. A site monitor needs Max Pages.',
				} as INodeProperties,
			]),
];

export const resourceProperties: INodeProperties[] = [
	// ---------- Operations ----------
	{
		displayName: 'Operation',
		name: 'operation',
		type: 'options',
		noDataExpression: true,
		displayOptions: on('job'),
		default: 'search',
		options: [
			{
				name: 'Search',
				value: 'search',
				action: 'Search job postings',
				description: "Search Spicrawl's index of open job postings; one item per posting",
			},
		],
	},
	{
		displayName: 'Operation',
		name: 'operation',
		type: 'options',
		noDataExpression: true,
		displayOptions: on('brand'),
		default: 'get',
		options: [
			{
				name: 'Get',
				value: 'get',
				action: "Get a site's brand assets",
				description: "Read a site's name, logos, icons, colors, fonts, images, videos and social links",
			},
		],
	},
	{
		displayName: 'Operation',
		name: 'operation',
		type: 'options',
		noDataExpression: true,
		displayOptions: on('monitor'),
		default: 'create',
		options: [
			{ name: 'Check Now', value: 'check', action: 'Check a monitor now', description: 'Run one check and return its outcome' },
			{ name: 'Create', value: 'create', action: 'Create a monitor', description: 'Start watching a page or a site for changes' },
			{ name: 'Delete', value: 'delete', action: 'Delete a monitor', description: 'Stop a monitor and remove its history' },
			{ name: 'Get', value: 'get', action: 'Get a monitor', description: 'Get one monitor' },
			{ name: 'Get Changes', value: 'changes', action: 'Get monitor changes', description: "Read a monitor's confirmed changes, newest first" },
			{ name: 'Get Many', value: 'getAll', action: 'Get many monitors', description: 'List your monitors' },
			{ name: 'Update', value: 'update', action: 'Update a monitor', description: 'Change a monitor, or turn it back on' },
		],
	},
	{
		displayName: 'Operation',
		name: 'operation',
		type: 'options',
		noDataExpression: true,
		displayOptions: on('webhook'),
		default: 'create',
		options: [
			{ name: 'Create', value: 'create', action: 'Create a webhook endpoint', description: 'Register an HTTPS endpoint for signed notifications' },
			{ name: 'Delete', value: 'delete', action: 'Delete a webhook endpoint', description: 'Remove an endpoint' },
			{ name: 'Get Many', value: 'getAll', action: 'Get many webhook endpoints', description: 'List your endpoints' },
			{ name: 'Send Test', value: 'test', action: 'Send a test ping', description: 'Queue a signed ping delivery to an endpoint' },
		],
	},

	// ---------- Job: Search ----------
	returnAll('job', 'search'),
	limit('job', 50, 25, 'search'),
	{
		displayName: 'Options',
		name: 'jobOptions',
		type: 'collection',
		placeholder: 'Add Option',
		displayOptions: on('job', 'search'),
		default: {},
		description: 'Without a title, at least one filter is required',
		options: [
			{
				displayName: 'Title',
				name: 'title',
				type: 'string',
				default: '',
				placeholder: 'e.g. "ui designer" -intern',
				description: 'Web-search syntax: words are ANDed, "quoted phrase", -exclude. Up to 200 characters.',
			},
			csv('Companies', 'companies', 'Comma-separated company names'),
			{ displayName: 'Posting ID', name: 'postingId', type: 'string', default: '', description: 'Look up one posting by its ID' },
			{ displayName: 'Posted Within', name: 'postedWithin', type: 'string', default: '', placeholder: 'e.g. 24h or 7d', description: '1h to 72h, or 1d to 30d' },
			{ displayName: 'First Seen Within', name: 'firstSeenWithin', type: 'string', default: '', placeholder: 'e.g. 24h or 7d', description: 'When Spicrawl first saw the posting: 1h to 72h, or 1d to 30d' },
			{ displayName: 'Region', name: 'region', type: 'string', default: '', description: 'Country name or code, or a city. Up to 100 characters.' },
			{ displayName: 'Country', name: 'country', type: 'string', default: '', placeholder: 'e.g. US', description: 'ISO 3166-1 alpha-2 country code' },
			multi('Workplace', 'workplace', ['remote', 'hybrid', 'onsite'], 'Remote or work-from-home is Remote'),
			{ displayName: 'Visa Sponsorship', name: 'visaSponsorship', type: 'boolean', default: true, description: 'Whether to return only postings that sponsor a visa' },
			multi('Platforms', 'platforms', ['greenhouse', 'lever', 'ashby', 'yc', 'wellfound', 'techtree', 'reddit', 'workable', 'smartrecruiters', 'recruitee', 'breezy', 'pinpoint', 'personio', 'workday'], 'Job boards to search'),
			multi('Seniority', 'seniority', ['intern', 'entry', 'mid', 'senior', 'lead', 'executive'], 'Seniority levels'),
			multi('Employment Type', 'employmentType', ['full_time', 'part_time', 'contract', 'internship', 'temporary'], 'Employment types'),
			csv('Skills', 'skills', 'Comma-separated; a posting must match all of them'),
			{ displayName: 'Language', name: 'language', type: 'string', default: '', placeholder: 'e.g. en', description: 'ISO 639-1 language code' },
			{ displayName: 'Salary Min (Yearly)', name: 'salaryMin', type: 'number', typeOptions: { minValue: 0, maxValue: 10000000 }, default: 0, description: 'Minimum yearly salary' },
			{ displayName: 'Salary Currency', name: 'salaryCurrency', type: 'string', default: '', placeholder: 'e.g. USD', description: 'ISO 4217 currency code. Only used with Salary Min.' },
			{
				displayName: 'Status',
				name: 'status',
				type: 'options',
				options: [
					{ name: 'Any', value: 'any' },
					{ name: 'Closed', value: 'closed' },
					{ name: 'Open', value: 'open' },
				],
				default: 'open',
			},
			{ displayName: 'Include Description', name: 'includeDescription', type: 'boolean', default: false, description: 'Whether to include each posting\'s full description' },
			{
				displayName: 'Find Contacts',
				name: 'findContacts',
				type: 'boolean',
				default: false,
				description: 'Whether to look up people to contact (5 extra credits per posting that gets contacts). Returns at most 10 postings per request.',
			},
		],
	},

	// ---------- Brand: Get ----------
	{
		displayName: 'URL',
		name: 'brandUrl',
		type: 'string',
		required: true,
		displayOptions: on('brand', 'get'),
		default: '',
		placeholder: 'e.g. https://example.com',
		description: 'The site to read. A request takes 5 to 20 seconds and costs 8 credits.',
	},
	{
		...multi(
			'Include',
			'include',
			['identity', 'logos', 'icons', 'colors', 'fonts', 'images', 'videos', 'socials'],
			'Sections to return. Leave empty for all of them.',
		),
		displayOptions: on('brand', 'get'),
	},
	{
		displayName: 'Options',
		name: 'brandOptions',
		type: 'collection',
		placeholder: 'Add Option',
		displayOptions: on('brand', 'get'),
		default: {},
		options: [
			{
				displayName: 'Pages',
				name: 'pages',
				type: 'number',
				typeOptions: { minValue: 1, maxValue: 5 },
				default: 1,
				description: 'Also read this many pages of the site (the start page, then sitemap pages) and merge them. Each page is billed as one render.',
			},
		],
	},

	// ---------- Monitor ----------
	{
		displayName: 'URL',
		name: 'monitorUrl',
		type: 'string',
		required: true,
		displayOptions: on('monitor', 'create'),
		default: '',
		placeholder: 'e.g. https://example.com/pricing',
		description: 'The page, or the start page of a site, to watch',
	},
	id('Monitor ID', 'monitorId', 'monitor', 'get', 'update', 'delete', 'check', 'changes'),
	{
		displayName: 'Options',
		name: 'monitorOptions',
		type: 'collection',
		placeholder: 'Add Option',
		displayOptions: on('monitor', 'create'),
		default: {},
		options: monitorFields(false),
	},
	{
		displayName: 'Update Fields',
		name: 'monitorUpdate',
		type: 'collection',
		placeholder: 'Add Field',
		displayOptions: on('monitor', 'update'),
		default: {},
		description: 'Send at least one field',
		options: monitorFields(true),
	},
	returnAll('monitor', 'getAll', 'changes'),
	limit('monitor', 100, 20, 'getAll', 'changes'),
	{
		displayName: 'Options',
		name: 'changeOptions',
		type: 'collection',
		placeholder: 'Add Option',
		displayOptions: on('monitor', 'changes'),
		default: {},
		options: [
			{
				displayName: 'Event ID',
				name: 'eventId',
				type: 'string',
				default: '',
				description: 'Return only this confirmed change, as given by a monitor.changed webhook',
			},
		],
	},

	// ---------- Webhook ----------
	{
		displayName: 'URL',
		name: 'webhookUrl',
		type: 'string',
		required: true,
		displayOptions: on('webhook', 'create'),
		default: '',
		placeholder: 'e.g. https://hooks.example.com/spicrawl',
		description: 'HTTPS URL that receives the notifications',
	},
	id('Webhook ID', 'webhookId', 'webhook', 'delete', 'test'),
	{
		displayName: 'Options',
		name: 'webhookOptions',
		type: 'collection',
		placeholder: 'Add Option',
		displayOptions: on('webhook', 'create'),
		default: {},
		description: 'The signing secret is returned once, in the output of this operation. Store it now.',
		options: [
			{ displayName: 'Name', name: 'name', type: 'string', default: '', description: 'At most 100 characters' },
			{
				...multi('Events', 'events', ['batch.completed', 'batch.failed', 'monitor.changed', 'monitor.failed'], 'Defaults to batch.completed and batch.failed'),
				options: [
					{ name: 'Batch Completed', value: 'batch.completed' },
					{ name: 'Batch Failed', value: 'batch.failed' },
					{ name: 'Monitor Changed', value: 'monitor.changed' },
					{ name: 'Monitor Failed', value: 'monitor.failed' },
				],
			},
			{
				displayName: 'Format',
				name: 'format',
				type: 'options',
				options: [
					{ name: 'Discord', value: 'discord' },
					{ name: 'JSON', value: 'json' },
					{ name: 'Slack', value: 'slack' },
				],
				default: 'json',
				description: 'Use Slack or Discord with an incoming-webhook URL',
			},
		],
	},
];
