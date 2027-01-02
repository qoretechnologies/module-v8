import { EQoreAppActionCode, QoreAppCreator, TQoreOptions } from '@qoretechnologies/ts-toolkit';
import { getQoreContextRequiredValues, humanizeNameTitle } from '../../../global/helpers';
import { BREVO_APP_NAME, BrevoError, extractBrevoError } from '../constants';
import { createBrevoClient } from '../helpers/constants';
import { getBrevoDealAllowedValues } from '../helpers/get-deal-allowed-values';
import { getBrevoDealAttributeOptionsTypeWithAllowedValues } from '../helpers/get-deal-attributes-allowed-values';
import { getBrevoContactAllowedValues } from '../helpers/get-contact-allowed-values';
import { getBrevoCompanyAllowedValues } from '../helpers/get-company-allowed-values';
import { optionalNumbers, optionalTypedIds, typedId } from '../helpers/typed-id';

const action = 'update_deal';

const options = {
  dealId: {
    type: 'string',
    required: true,
    allowed_values_creatable: true,
    get_allowed_values: getBrevoDealAllowedValues,
  },
  name: {
    type: 'string',
    required: false,
  },
  attributes: {
    type: 'hash',
    required: false,
    preselected: true,
    get_dynamic_type: getBrevoDealAttributeOptionsTypeWithAllowedValues,
  },
  linkedContactsIds: {
    type: {
      type: 'list',
      element_type: 'number',
    },
    element_allowed_values_creatable: true,
    get_element_allowed_values: getBrevoContactAllowedValues,
    required: false,
  },
  linkedCompaniesIds: {
    type: {
      type: 'list',
      element_type: 'string',
    },
    element_allowed_values_creatable: true,
    get_element_allowed_values: getBrevoCompanyAllowedValues,
    required: false,
  },
} satisfies TQoreOptions;

const updateDeal = QoreAppCreator.createLocalizedAction<typeof options>({
  app: BREVO_APP_NAME,
  action,
  action_code: EQoreAppActionCode.ACTION,
  options,
  api_function: async (obj, _opts, context) => {
    const { token, dealId } = getQoreContextRequiredValues({
      context: { ...context, opts: obj },
      optionFields: ['dealId'],
      connectionFields: ['token'],
      ErrorClass: BrevoError,
    });

    const { name, attributes, linkedContactsIds, linkedCompaniesIds } = obj || {};
    const checkedDealId = typedId(dealId, 'dealId');
    const checkedLinkedCompaniesIds = optionalTypedIds(linkedCompaniesIds, 'linkedCompaniesIds');

    const checkedLinkedContactsIds = optionalNumbers(linkedContactsIds, 'linkedContactsIds');
    const client = createBrevoClient(token);

    try {
      const updateBody = {
        ...(name && { name }),
        ...(attributes && Object.keys(attributes).length > 0 && { attributes }),
      };
      const linkBody = {
        ...(checkedLinkedContactsIds?.length && { linkContactIds: checkedLinkedContactsIds }),
        ...(checkedLinkedCompaniesIds?.length && {
          linkCompanyIds: checkedLinkedCompaniesIds,
        }),
      };
      const hasUpdate = Object.keys(updateBody).length > 0;
      const hasLinks = Object.keys(linkBody).length > 0;

      let fieldsSaved = false;
      if (hasUpdate || !hasLinks) {
        await client.dealsClient.crmDealsIdPatch(checkedDealId, updateBody);
        fieldsSaved = hasUpdate;
      }
      if (hasLinks) {
        try {
          await client.dealsClient.crmDealsLinkUnlinkIdPatch(checkedDealId, linkBody);
        } catch (linkError) {
          if (fieldsSaved) {
            throw new BrevoError(
              `Failed to ${humanizeNameTitle(action)}: deal fields were saved, but links were not updated: ${extractBrevoError(linkError)}`
            );
          }
          throw linkError;
        }
      }

      return { success: true };
    } catch (error) {
      if (error instanceof BrevoError) {
        throw error;
      }
      throw new BrevoError(`Failed to ${humanizeNameTitle(action)}: ${extractBrevoError(error)}`);
    }
  },
  response_type: {
    type: 'hash',
    fields: {
      success: { type: 'bool' },
    },
  },
});

export default updateDeal;
