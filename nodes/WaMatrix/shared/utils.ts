import type { IDataObject } from 'n8n-workflow';

/**
 * Digits only, no leading "+", so "+91 98765-43210" and "919876543210" compare equal.
 */
export function phoneDigits(phone: unknown): string {
	return String(phone ?? '').replace(/\D/g, '');
}

/**
 * The international format WaMatrix stores ("+" then 7–15 digits), or null when the input
 * can't be one.
 */
export function toE164(phone: unknown): string | null {
	const digits = phoneDigits(phone);
	return /^[1-9]\d{6,14}$/.test(digits) ? `+${digits}` : null;
}

export type HeaderType = 'none' | 'text' | 'image' | 'video' | 'document';

export interface TemplateParameterInput {
	headerType?: HeaderType;
	headerText?: string;
	headerMediaUrl?: string;
	headerDocumentFilename?: string;
	bodyVariables?: string[];
	buttonVariables?: Array<{ index: number; value: string }>;
}

/**
 * Turns the node's friendly template fields into the Meta `components` array the
 * WaMatrix API forwards. Empty sections are left out, because the API rejects a
 * send whose parameter count differs from the template's.
 */
export function buildTemplateComponents(input: TemplateParameterInput): IDataObject[] {
	const components: IDataObject[] = [];
	const headerType = input.headerType ?? 'none';

	if (headerType === 'text' && (input.headerText ?? '') !== '') {
		components.push({ type: 'header', parameters: [{ type: 'text', text: input.headerText }] });
	}

	if (headerType === 'image' || headerType === 'video' || headerType === 'document') {
		const media: IDataObject = { link: input.headerMediaUrl ?? '' };
		if (headerType === 'document' && (input.headerDocumentFilename ?? '') !== '') {
			media.filename = input.headerDocumentFilename;
		}
		components.push({ type: 'header', parameters: [{ type: headerType, [headerType]: media }] });
	}

	const body = input.bodyVariables ?? [];
	if (body.length > 0) {
		components.push({
			type: 'body',
			parameters: body.map((text) => ({ type: 'text', text: String(text) })),
		});
	}

	for (const button of input.buttonVariables ?? []) {
		components.push({
			type: 'button',
			sub_type: 'url',
			index: String(button.index),
			parameters: [{ type: 'text', text: String(button.value) }],
		});
	}

	return components;
}

/**
 * One box in "Map Template Variables". `id` uses letters, digits and underscores only
 * (n8n treats dots in parameter paths as nesting) and encodes where the value goes, so
 * the send can be rebuilt from the ids alone:
 *
 * - `header_text_<var>`, `header_image|video|document`, `header_filename`
 * - `header_latitude`, `header_longitude`, `header_location_name`, `header_location_address`
 * - `body_<var>`, `button_<index>` (URL suffix), `button_<index>_coupon` (copy code)
 * - `otp_code` or `otp_code_b<index>` (authentication templates)
 * - `card<n>_image|video`, `card<n>_body_<var>`, `card<n>_button_<index>`
 *
 * `<var>` is the number of a `{{1}}` variable or the name of a `{{customer_name}}` one;
 * `<index>` is the button's real position in the template.
 */
export interface TemplateVariableField {
	id: string;
	label: string;
	required: boolean;
}

const VARIABLE = /\{\{\s*([a-z_][a-z0-9_]*|\d+)\s*\}\}/gi;

/**
 * Example values WaMatrix's own template builder fills in when the user typed none.
 * Showing "(e.g. Value 1)" would only confuse, so these are hidden.
 */
const PLACEHOLDER_EXAMPLE = /^(value \d+|sample value|example-value)$/i;

function upper(value: unknown): string {
	return String(value ?? '').toUpperCase();
}

function asComponents(value: unknown): IDataObject[] {
	return Array.isArray(value) ? (value as IDataObject[]).filter((c) => typeof c === 'object' && c !== null) : [];
}

function findComponent(components: IDataObject[], type: string): IDataObject | undefined {
	return components.find((component) => upper(component.type) === type);
}

/**
 * Distinct variables in order of first appearance.
 */
function variablesIn(text: unknown): string[] {
	const found: string[] = [];
	for (const match of String(text ?? '').matchAll(VARIABLE)) {
		if (!found.includes(match[1])) {
			found.push(match[1]);
		}
	}
	return found;
}

/**
 * The words around a variable, with the variable shown as "___", so the user sees
 * where the value lands: `"Hello ___,"`.
 */
export function variableContext(text: unknown, variable: string): string {
	const source = String(text ?? '');
	const pattern = new RegExp(`\\{\\{\\s*${variable}\\s*\\}\\}`, 'i');
	const match = pattern.exec(source);
	if (match === null) {
		return '';
	}

	const clean = (part: string) => part.replace(VARIABLE, '…').replace(/\s+/g, ' ');
	const beforeText = clean(source.slice(0, match.index));
	const afterText = clean(source.slice(match.index + match[0].length));
	const words = (text: string) => (text.trim() === '' ? [] : text.trim().split(' '));

	// Keep the space next to the blank ("Hello ___" vs "Hi___") but count only real words.
	const before = words(beforeText).slice(-3).join(' ') + (beforeText.endsWith(' ') ? ' ' : '');
	const after = (afterText.startsWith(' ') ? ' ' : '') + words(afterText).slice(0, 3).join(' ');

	return `"${`${before}___${after}`.trim()}"`;
}

function exampleSuffix(example: unknown): string {
	const value = String(example ?? '').trim();
	return value === '' || PLACEHOLDER_EXAMPLE.test(value) ? '' : ` (e.g. ${value})`;
}

/**
 * Meta's example for one variable: `body_text[0][n-1]` for numbered variables,
 * `body_text_named_params[].example` for named ones (same for `header_text`).
 */
function exampleFor(component: IDataObject, key: 'body_text' | 'header_text', variable: string): unknown {
	const example = (component.example as IDataObject) ?? {};

	if (/^\d+$/.test(variable)) {
		const values = example[key] as unknown;
		const row = Array.isArray(values) && Array.isArray(values[0]) ? (values[0] as unknown[]) : values;
		return Array.isArray(row) ? row[Number(variable) - 1] : undefined;
	}

	const named = (example[`${key}_named_params`] as IDataObject[]) ?? [];
	return named.find((param) => param.param_name === variable)?.example;
}

function variableLabel(variable: string): string {
	return /^\d+$/.test(variable) ? `Variable ${variable}` : variable;
}

function bodyFields(body: IDataObject | undefined, idPrefix: string, labelPrefix: string): TemplateVariableField[] {
	if (body === undefined) {
		return [];
	}
	return variablesIn(body.text).map((variable) => ({
		id: `${idPrefix}body_${variable}`,
		label: [
			`${labelPrefix}Body · ${variableLabel(variable)}`,
			variableContext(body.text, variable),
		]
			.filter(Boolean)
			.join(' · ') + exampleSuffix(exampleFor(body, 'body_text', variable)),
		required: true,
	}));
}

/**
 * URL buttons with a variable and copy-code buttons, at their real template index.
 */
function buttonFields(
	buttons: IDataObject | undefined,
	idPrefix: string,
	labelPrefix: string,
	allowCopyCode: boolean,
): TemplateVariableField[] {
	const fields: TemplateVariableField[] = [];

	((buttons?.buttons as IDataObject[]) ?? []).forEach((button, index) => {
		const type = upper(button.type);
		const name = button.text ? `"${String(button.text)}"` : `${index + 1}`;

		if (type === 'URL' && variablesIn(button.url).length > 0) {
			const url = String(button.url ?? '');
			const prefix = url.slice(0, url.search(/\{\{/));
			const example = String((Array.isArray(button.example) ? button.example[0] : button.example) ?? '');
			fields.push({
				id: `${idPrefix}button_${index}`,
				label:
					`${labelPrefix}Button ${name} · link ends with ___` +
					exampleSuffix(example.startsWith(prefix) ? example.slice(prefix.length) : example),
				required: true,
			});
		}

		if (allowCopyCode && type === 'COPY_CODE') {
			fields.push({
				id: `${idPrefix}button_${index}_coupon`,
				label: `${labelPrefix}Button ${name} · Coupon Code` + exampleSuffix(button.example),
				required: true,
			});
		}
	});

	return fields;
}

function headerFields(header: IDataObject | undefined): TemplateVariableField[] {
	if (header === undefined) {
		return [];
	}

	const format = upper(header.format || 'TEXT');

	if (format === 'TEXT') {
		return variablesIn(header.text).map((variable) => ({
			id: `header_text_${variable}`,
			label:
				`Header · Text ${variableLabel(variable)}` +
				exampleSuffix(exampleFor(header, 'header_text', variable)),
			required: true,
		}));
	}

	if (format === 'IMAGE' || format === 'VIDEO' || format === 'DOCUMENT') {
		const kind = format.charAt(0) + format.slice(1).toLowerCase();
		const fields = [{ id: `header_${format.toLowerCase()}`, label: `Header · ${kind} URL`, required: true }];
		if (format === 'DOCUMENT') {
			fields.push({ id: 'header_filename', label: 'Header · File Name', required: false });
		}
		return fields;
	}

	if (format === 'LOCATION') {
		return [
			{ id: 'header_latitude', label: 'Header · Location Latitude', required: true },
			{ id: 'header_longitude', label: 'Header · Location Longitude', required: true },
			{ id: 'header_location_name', label: 'Header · Location Name', required: false },
			{ id: 'header_location_address', label: 'Header · Location Address', required: false },
		];
	}

	return [];
}

/**
 * The boxes a template needs, in the order they appear in the message, read from the
 * template's stored Meta `components`.
 */
export function templateToFields(components: unknown, category?: unknown): TemplateVariableField[] {
	const list = asComponents(components);
	const body = findComponent(list, 'BODY');
	const buttons = findComponent(list, 'BUTTONS');

	// Authentication templates carry one code, sent in the body and in the copy-code button.
	if (upper(category) === 'AUTHENTICATION') {
		const urlButton = ((buttons?.buttons as IDataObject[]) ?? []).findIndex(
			(button) =>
				upper(button.type) === 'OTP' || (upper(button.type) === 'URL' && variablesIn(button.url).length > 0),
		);
		return [
			{
				id: urlButton >= 0 ? `otp_code_b${urlButton}` : 'otp_code',
				label: 'Verification Code',
				required: true,
			},
		];
	}

	const fields = [
		...headerFields(findComponent(list, 'HEADER')),
		...bodyFields(body, '', ''),
		...buttonFields(buttons, '', '', true),
	];

	const carousel = findComponent(list, 'CAROUSEL');
	((carousel?.cards as IDataObject[]) ?? []).forEach((card, index) => {
		const cardComponents = asComponents(card.components);
		const cardHeader = findComponent(cardComponents, 'HEADER');
		const format = upper(cardHeader?.format || 'IMAGE');
		const label = `Card ${index + 1} · `;

		fields.push({
			id: `card${index}_${format === 'VIDEO' ? 'video' : 'image'}`,
			label: `${label}${format === 'VIDEO' ? 'Video' : 'Image'} URL`,
			required: true,
		});
		fields.push(...bodyFields(findComponent(cardComponents, 'BODY'), `card${index}_`, label));
		fields.push(...buttonFields(findComponent(cardComponents, 'BUTTONS'), `card${index}_`, label, false));
	});

	return fields;
}

function textParameter(variable: string, value: string): IDataObject {
	return /^\d+$/.test(variable)
		? { type: 'text', text: value }
		: { type: 'text', parameter_name: variable, text: value };
}

/**
 * A media header/card parameter: a numeric value is an uploaded WhatsApp media id,
 * anything else a public link.
 */
function mediaParameter(kind: string, value: string, filename?: string): IDataObject {
	const media: IDataObject = /^\d+$/.test(value) ? { id: value } : { link: value };
	if (filename) {
		media.filename = filename;
	}
	return { type: kind, [kind]: media };
}

interface ComponentGroup {
	header: IDataObject[];
	body: Array<{ variable: string; value: string }>;
	buttons: Map<number, IDataObject>;
}

function newGroup(): ComponentGroup {
	return { header: [], body: [], buttons: new Map() };
}

function byVariableOrder(a: { variable: string }, b: { variable: string }): number {
	const numeric = /^\d+$/.test(a.variable) && /^\d+$/.test(b.variable);
	return numeric ? Number(a.variable) - Number(b.variable) : 0;
}

function groupToComponents(group: ComponentGroup): IDataObject[] {
	const components: IDataObject[] = [];

	if (group.header.length > 0) {
		components.push({ type: 'header', parameters: group.header });
	}
	if (group.body.length > 0) {
		components.push({
			type: 'body',
			parameters: [...group.body].sort(byVariableOrder).map((entry) => textParameter(entry.variable, entry.value)),
		});
	}
	[...group.buttons.keys()]
		.sort((a, b) => a - b)
		.forEach((index) => components.push(group.buttons.get(index) as IDataObject));

	return components;
}

function urlButton(index: number, value: string): IDataObject {
	return { type: 'button', sub_type: 'url', index: String(index), parameters: [{ type: 'text', text: value }] };
}

/**
 * Rebuilds the WhatsApp `components` array from the mapped boxes. `fieldIds` is the
 * mapper's field list in template order; `values` holds the resolved value per id.
 * Optional boxes left blank are skipped; required ones are checked by the caller.
 */
export function valuesToComponents(fieldIds: string[], values: Record<string, unknown>): IDataObject[] {
	const value = (id: string) => {
		const raw = values[id];
		return raw === undefined || raw === null ? '' : String(raw);
	};

	const main = newGroup();
	const cards = new Map<number, ComponentGroup>();
	const location: IDataObject = {};
	let documentHeader: string | undefined;

	for (const id of fieldIds) {
		const otp = /^otp_code(?:_b(\d+))?$/.exec(id);
		if (otp !== null) {
			main.body.push({ variable: '1', value: value(id) });
			if (otp[1] !== undefined) {
				main.buttons.set(Number(otp[1]), urlButton(Number(otp[1]), value(id)));
			}
			continue;
		}

		const card = /^card(\d+)_(.+)$/.exec(id);
		const group = card === null ? main : (cards.get(Number(card[1])) ?? newGroup());
		if (card !== null) {
			cards.set(Number(card[1]), group);
		}
		const rest = card === null ? id : card[2];
		let match: RegExpExecArray | null;

		if ((match = /^(?:header_)?(image|video|document)$/.exec(rest)) !== null) {
			if (match[1] === 'document') {
				documentHeader = value(id);
			} else {
				group.header.push(mediaParameter(match[1], value(id)));
			}
		} else if (rest === 'header_filename') {
			continue;
		} else if ((match = /^header_text_(.+)$/.exec(rest)) !== null) {
			group.header.push(textParameter(match[1], value(id)));
		} else if ((match = /^header_(latitude|longitude|location_name|location_address)$/.exec(rest)) !== null) {
			if (value(id).trim() !== '') {
				location[match[1].replace('location_', '')] = value(id);
			}
		} else if ((match = /^body_(.+)$/.exec(rest)) !== null) {
			group.body.push({ variable: match[1], value: value(id) });
		} else if ((match = /^button_(\d+)_coupon$/.exec(rest)) !== null) {
			group.buttons.set(Number(match[1]), {
				type: 'button',
				sub_type: 'copy_code',
				index: match[1],
				parameters: [{ type: 'coupon_code', coupon_code: value(id) }],
			});
		} else if ((match = /^button_(\d+)$/.exec(rest)) !== null) {
			group.buttons.set(Number(match[1]), urlButton(Number(match[1]), value(id)));
		}
	}

	if (documentHeader !== undefined) {
		const filename = value('header_filename').trim();
		main.header.push(mediaParameter('document', documentHeader, filename || undefined));
	}
	if (Object.keys(location).length > 0) {
		main.header.push({ type: 'location', location });
	}

	const components = groupToComponents(main);

	if (cards.size > 0) {
		components.push({
			type: 'carousel',
			cards: [...cards.keys()]
				.sort((a, b) => a - b)
				.map((index) => ({ card_index: index, components: groupToComponents(cards.get(index) as ComponentGroup) })),
		});
	}

	return components;
}

/**
 * The first required box whose value is missing or blank after trimming. n8n drops a
 * box left empty from the saved values, so the field list, not the values, is walked.
 */
export function firstEmptyField(
	fields: Array<{ id: string; displayName?: string; required?: boolean; display?: boolean; removed?: boolean }>,
	values: Record<string, unknown> | null | undefined,
): string | null {
	for (const field of fields) {
		if (field.display === false || field.removed === true || field.required === false) {
			continue;
		}
		const raw = values?.[field.id];
		if (raw === undefined || raw === null || String(raw).trim() === '') {
			return field.displayName ?? field.id;
		}
	}
	return null;
}
