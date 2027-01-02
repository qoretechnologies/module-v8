import { EQoreAppActionCode, QoreAppCreator, TQoreOptions } from '@qoretechnologies/ts-toolkit';
import { getQoreContextRequiredValues, humanizeNameTitle } from '../../../global/helpers';
import { ACTIVE_DIRECTORY_APP_NAME, ActiveDirectoryError } from '../constants';
import { createActiveDirectoryClient } from '../helpers/constants';
import { getActiveDirectoryGroupAllowedValues } from '../helpers/get-group-allowed-values';
import { getActiveDirectoryUserAllowedValues } from '../helpers/get-user-allowed-values';
import { checkPathId, encodePathId } from '../../../global/helpers/path-id';

const action = 'remove_user_from_group';

const options = {
  group_id: {
    type: 'string',
    required: true,
    allowed_values_creatable: true,
    get_allowed_values: getActiveDirectoryGroupAllowedValues,
    on_change: ['refetch'],
  },
  user_id: {
    type: 'string',
    required: true,
    allowed_values_creatable: true,
    get_allowed_values: getActiveDirectoryUserAllowedValues,
    depends_on: ['group_id'],
  },
} satisfies TQoreOptions;

const removeUserFromGroup = QoreAppCreator.createLocalizedAction<typeof options>({
  app: ACTIVE_DIRECTORY_APP_NAME,
  action,
  action_code: EQoreAppActionCode.ACTION,
  options,
  api_function: async (obj, _opts, context) => {
    const { token, user_id, group_id } = getQoreContextRequiredValues({
      context: { ...context, opts: obj },
      connectionFields: ['token'],
      optionFields: ['user_id', 'group_id'],
      ErrorClass: ActiveDirectoryError,
    });

    checkPathId(user_id, 'user_id', ActiveDirectoryError);
    checkPathId(group_id, 'group_id', ActiveDirectoryError);

    const client = createActiveDirectoryClient(token);

    try {
      await client
        .api(
          `/groups/${encodePathId(group_id, 'group_id', ActiveDirectoryError)}/members/${encodePathId(user_id, 'user_id', ActiveDirectoryError)}/$ref`
        )
        .delete();
    } catch (error) {
      throw new ActiveDirectoryError(`Failed to ${humanizeNameTitle(action)}: ${error.message}`);
    }
  },
});

export default removeUserFromGroup;
