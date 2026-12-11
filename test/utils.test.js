const { test } = require('node:test');
const assert = require('node:assert/strict');
const {
	buildTemplateComponents,
	phoneDigits,
	toE164,
} = require('../dist/nodes/WaMatrix/shared/utils');

test('phone numbers normalise to the format WaMatrix stores', () => {
	assert.equal(phoneDigits('+91 98765-43210'), '919876543210');
	assert.equal(toE164('+91 98765 43210'), '+919876543210');
	assert.equal(toE164('919876543210'), '+919876543210');
	assert.equal(toE164('0123456789'), null);
	assert.equal(toE164('12345'), null);
	assert.equal(toE164(''), null);
});

test('no variables means no components, so the API sees none', () => {
	assert.deepEqual(buildTemplateComponents({}), []);
	assert.deepEqual(buildTemplateComponents({ headerType: 'text', headerText: '' }), []);
});

test('body variables keep their order', () => {
	assert.deepEqual(buildTemplateComponents({ bodyVariables: ['Asha', '#A123'] }), [
		{
			type: 'body',
			parameters: [
				{ type: 'text', text: 'Asha' },
				{ type: 'text', text: '#A123' },
			],
		},
	]);
});

test('media headers, document filenames and URL buttons use the Cloud API shapes', () => {
	const components = buildTemplateComponents({
		headerType: 'document',
		headerMediaUrl: 'https://example.com/i.pdf',
		headerDocumentFilename: 'invoice.pdf',
		buttonVariables: [{ index: 1, value: 'order/42' }],
	});

	assert.deepEqual(components, [
		{
			type: 'header',
			parameters: [
				{
					type: 'document',
					document: { link: 'https://example.com/i.pdf', filename: 'invoice.pdf' },
				},
			],
		},
		{
			type: 'button',
			sub_type: 'url',
			index: '1',
			parameters: [{ type: 'text', text: 'order/42' }],
		},
	]);
});

test('a text header becomes a header text parameter', () => {
	assert.deepEqual(buildTemplateComponents({ headerType: 'text', headerText: 'Diwali' }), [
		{ type: 'header', parameters: [{ type: 'text', text: 'Diwali' }] },
	]);
});

const {
	firstEmptyField,
	templateToFields,
	valuesToComponents,
	variableContext,
} = require('../dist/nodes/WaMatrix/shared/utils');

const ids = (fields) => fields.map((field) => field.id);

test('a text header and body variables become labelled boxes with their examples', () => {
	const fields = templateToFields([
		{ type: 'HEADER', format: 'TEXT', text: 'Order {{1}}', example: { header_text: ['ORD-1'] } },
		{
			type: 'BODY',
			text: 'Hello {{1}}, your order {{2}} has shipped.',
			example: { body_text: [['John', 'Value 2']] },
		},
	]);

	assert.deepEqual(ids(fields), ['header_text_1', 'body_1', 'body_2']);
	assert.equal(fields[0].label, 'Header · Text Variable 1 (e.g. ORD-1)');
	assert.equal(fields[1].label, 'Body · Variable 1 · "Hello ___, your order" (e.g. John)');
	// WaMatrix's own placeholder examples are not shown.
	assert.equal(fields[2].label, 'Body · Variable 2 · "…, your order ___ has shipped."');
});

test('a header without variables needs no box; media headers need their URL', () => {
	assert.deepEqual(ids(templateToFields([{ type: 'HEADER', format: 'TEXT', text: 'Hi' }])), []);
	assert.deepEqual(ids(templateToFields([{ type: 'HEADER', format: 'IMAGE' }])), ['header_image']);

	const doc = templateToFields([{ type: 'HEADER', format: 'DOCUMENT' }]);
	assert.deepEqual(ids(doc), ['header_document', 'header_filename']);
	assert.equal(doc[1].required, false);
});

test('URL buttons keep their real position; quick replies get no box', () => {
	const fields = templateToFields([
		{ type: 'BODY', text: 'Hi' },
		{
			type: 'BUTTONS',
			buttons: [
				{ type: 'QUICK_REPLY', text: 'Stop' },
				{
					type: 'URL',
					text: 'Track order',
					url: 'https://shop.test/track/{{1}}',
					example: ['https://shop.test/track/ORD-1042'],
				},
			],
		},
	]);

	assert.deepEqual(ids(fields), ['button_1']);
	assert.equal(fields[0].label, 'Button "Track order" · link ends with ___ (e.g. ORD-1042)');
});

test('named variables are sent with their parameter_name', () => {
	const fields = templateToFields([{ type: 'BODY', text: 'Hi {{customer_name}}, order {{order_id}}' }]);
	assert.deepEqual(ids(fields), ['body_customer_name', 'body_order_id']);

	assert.deepEqual(valuesToComponents(ids(fields), { body_customer_name: 'Asha', body_order_id: 'A1' }), [
		{
			type: 'body',
			parameters: [
				{ type: 'text', parameter_name: 'customer_name', text: 'Asha' },
				{ type: 'text', parameter_name: 'order_id', text: 'A1' },
			],
		},
	]);
});

test('header, body and URL button values rebuild the Cloud API components in order', () => {
	const components = valuesToComponents(['header_document', 'header_filename', 'body_2', 'body_1', 'button_1'], {
		header_document: 'https://x.test/i.pdf',
		header_filename: 'invoice.pdf',
		body_1: 'Asha',
		body_2: 42,
		button_1: 'ORD-1',
	});

	assert.deepEqual(components, [
		{
			type: 'header',
			parameters: [{ type: 'document', document: { link: 'https://x.test/i.pdf', filename: 'invoice.pdf' } }],
		},
		{
			type: 'body',
			parameters: [
				{ type: 'text', text: 'Asha' },
				{ type: 'text', text: '42' },
			],
		},
		{ type: 'button', sub_type: 'url', index: '1', parameters: [{ type: 'text', text: 'ORD-1' }] },
	]);
});

test('carousel cards get a header, body and button box each, and send as a carousel', () => {
	const card = {
		components: [
			{ type: 'HEADER', format: 'IMAGE' },
			{ type: 'BODY', text: '{{1}} now at {{2}}', example: { body_text: [['Running shoes', '2,999']] } },
			{
				type: 'BUTTONS',
				buttons: [
					{ type: 'QUICK_REPLY', text: 'More' },
					{ type: 'URL', text: 'Shop', url: 'https://shop.test/p/{{1}}', example: ['https://shop.test/p/SKU-101'] },
				],
			},
		],
	};
	const fields = templateToFields([
		{ type: 'BODY', text: 'Deals for {{1}}' },
		{ type: 'CAROUSEL', cards: [card, card] },
	]);

	assert.deepEqual(ids(fields), [
		'body_1',
		'card0_image',
		'card0_body_1',
		'card0_body_2',
		'card0_button_1',
		'card1_image',
		'card1_body_1',
		'card1_body_2',
		'card1_button_1',
	]);
	assert.equal(fields[1].label, 'Card 1 · Image URL');
	assert.equal(fields[2].label, 'Card 1 · Body · Variable 1 · "___ now at …" (e.g. Running shoes)');
	assert.equal(fields[4].label, 'Card 1 · Button "Shop" · link ends with ___ (e.g. SKU-101)');

	const values = Object.fromEntries(ids(fields).map((id) => [id, `v-${id}`]));
	const components = valuesToComponents(ids(fields), values);

	assert.deepEqual(components[0], { type: 'body', parameters: [{ type: 'text', text: 'v-body_1' }] });
	assert.deepEqual(components[1].type, 'carousel');
	assert.deepEqual(components[1].cards[1], {
		card_index: 1,
		components: [
			{ type: 'header', parameters: [{ type: 'image', image: { link: 'v-card1_image' } }] },
			{
				type: 'body',
				parameters: [
					{ type: 'text', text: 'v-card1_body_1' },
					{ type: 'text', text: 'v-card1_body_2' },
				],
			},
			{ type: 'button', sub_type: 'url', index: '1', parameters: [{ type: 'text', text: 'v-card1_button_1' }] },
		],
	});
});

test('an authentication template asks for the code once and sends it in body and button', () => {
	const fields = templateToFields(
		[
			{ type: 'BODY', text: '*{{1}}* is your verification code.' },
			{ type: 'BUTTONS', buttons: [{ type: 'URL', text: 'Copy code', url: 'https://www.whatsapp.com/otp/code/?code=otp{{1}}' }] },
		],
		'AUTHENTICATION',
	);
	assert.deepEqual(ids(fields), ['otp_code_b0']);

	assert.deepEqual(
		ids(templateToFields([{ type: 'BUTTONS', buttons: [{ type: 'OTP', otp_type: 'COPY_CODE' }] }], 'AUTHENTICATION')),
		['otp_code_b0'],
	);

	assert.deepEqual(valuesToComponents(ids(fields), { otp_code_b0: '123456' }), [
		{ type: 'body', parameters: [{ type: 'text', text: '123456' }] },
		{ type: 'button', sub_type: 'url', index: '0', parameters: [{ type: 'text', text: '123456' }] },
	]);
});

test('location headers and copy-code buttons use their own parameter shapes', () => {
	const fields = templateToFields([
		{ type: 'HEADER', format: 'LOCATION' },
		{ type: 'BODY', text: 'See you' },
		{ type: 'BUTTONS', buttons: [{ type: 'COPY_CODE', example: 'SAVE10' }] },
	]);
	assert.deepEqual(ids(fields), [
		'header_latitude',
		'header_longitude',
		'header_location_name',
		'header_location_address',
		'button_0_coupon',
	]);

	assert.deepEqual(
		valuesToComponents(ids(fields), { header_latitude: '23.0', header_longitude: '72.5', button_0_coupon: 'SAVE10' }),
		[
			{ type: 'header', parameters: [{ type: 'location', location: { latitude: '23.0', longitude: '72.5' } }] },
			{
				type: 'button',
				sub_type: 'copy_code',
				index: '0',
				parameters: [{ type: 'coupon_code', coupon_code: 'SAVE10' }],
			},
		],
	);
});

test('the empty-value check finds blank and missing required boxes, skipping optional ones', () => {
	const schema = [
		{ id: 'header_filename', displayName: 'Header · File Name', required: false },
		{ id: 'body_1', displayName: 'Body · Variable 1', required: true },
		{ id: 'body_2', displayName: 'Body · Variable 2', required: true },
	];

	assert.equal(firstEmptyField(schema, { body_1: 'Asha', body_2: 'x' }), null);
	assert.equal(firstEmptyField(schema, { body_1: '   ', body_2: 'x' }), 'Body · Variable 1');
	// n8n drops a box left blank from the saved values entirely.
	assert.equal(firstEmptyField(schema, { body_1: 'Asha' }), 'Body · Variable 2');
	assert.equal(firstEmptyField(schema, null), 'Body · Variable 1');
	assert.equal(firstEmptyField([{ ...schema[1], removed: true }], {}), null);
});

test('variable context shows the words around the blank', () => {
	assert.equal(variableContext('Hello {{1}},', '1'), '"Hello ___,"');
	assert.equal(variableContext('No variable here', '1'), '');
});
