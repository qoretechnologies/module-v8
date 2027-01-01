import { EQoreAppActionCode, QoreAppCreator, TQoreOptions } from '@qoretechnologies/ts-toolkit';
import { getQoreContextRequiredValues, humanizeNameTitle } from '../../../global/helpers';
import { checkPathId } from '../../../global/helpers/path-id';
import { AZURE_DEVOPS_APP_NAME, AzureDevOpsError } from '../constants';
import { createAzureDevOpsClient } from '../helpers/constants';
import { getAzureDevOpsProjectAllowedValues } from '../helpers/get-project-allowed-values';
import { getAzureDevOpsWorkItemAllowedValues } from '../helpers/get-work-item-allowed-values';
import { optionalTypedId } from '../helpers/typed-id';

const action = 'delete_work_item';

const options = {
  project: {
    type: 'string',
    required: false,
    preselected: true,
    allowed_values_creatable: true,
    get_allowed_values: getAzureDevOpsProjectAllowedValues,
    on_change: ['refetch'],
  },
  id: {
    type: 'number',
    required: true,
    allowed_values_creatable: true,
    get_allowed_values: getAzureDevOpsWorkItemAllowedValues,
  },
} satisfies TQoreOptions;

const DeleteWorkItem = QoreAppCreator.createLocalizedAction<typeof options>({
  app: AZURE_DEVOPS_APP_NAME,
  action,
  action_code: EQoreAppActionCode.ACTION,
  options,
  api_function: async (obj, _opts, context) => {
    const { id, token, organization } = getQoreContextRequiredValues({
      context: { ...context, opts: obj },
      connectionFields: ['organization', 'token'],
      optionFields: ['id'],
      ErrorClass: AzureDevOpsError,
    });

    try {
      const { project } = obj || {};
      // the client encodes both, but takes "." and ".."
      checkPathId(id, 'id', AzureDevOpsError);
      const checkedProject = optionalTypedId(project, 'project');

      const client = createAzureDevOpsClient({ token, organization });
      const coreApi = await client.getWorkItemTrackingApi();

      await coreApi.deleteWorkItem(id, checkedProject);

      return {
        id,
        project,
        success: true,
      };
    } catch (error) {
      throw new AzureDevOpsError(`Failed to ${humanizeNameTitle(action)}: ${error}`);
    }
  },
  response_type: {
    type: 'hash',
    fields: {
      id: { type: 'number' },
      project: { type: 'string' },
      success: { type: 'bool' },
    },
  },
});

export default DeleteWorkItem;
