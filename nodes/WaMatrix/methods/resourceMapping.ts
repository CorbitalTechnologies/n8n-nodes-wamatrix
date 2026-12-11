import type { IDataObject, ILoadOptionsFunctions, ResourceMapperFields } from 'n8n-workflow';
import { waMatrixApiRequest } from '../shared/transport';
import { templateToFields } from '../shared/utils';

/**
 * One box per variable of the selected template: header, body, buttons and carousel
 * cards. A template chosen by expression can't be read at design time, so it shows none.
 */
export async function getTemplateVariables(this: ILoadOptionsFunctions): Promise<ResourceMapperFields> {
	const templateId = Number(this.getCurrentNodeParameter('templateId'));
	if (!Number.isInteger(templateId) || templateId <= 0) {
		return { fields: [] };
	}

	const response = await waMatrixApiRequest.call(this, 'GET', `/templates/${templateId}`);
	const template = (response.data as IDataObject) ?? {};

	return {
		fields: templateToFields(template.components, template.category).map((field) => ({
			id: field.id,
			displayName: field.label,
			type: 'string',
			required: field.required,
			display: true,
			defaultMatch: false,
			canBeUsedToMatch: false,
		})),
	};
}
