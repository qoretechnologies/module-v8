// Copyright 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT

import {
  EQoreAppActionCode,
  QoreAppCreator,
  TQoreOptions,
  TQoreResponseType,
} from '@qoretechnologies/ts-toolkit';
import { getQoreContextRequiredValues } from '../../../global/helpers';
import { ODOO_APP_NAME, OdooError } from '../constants';
import { createOdooClient, getOdooConnection } from '../helpers/constants';
import { getOdooCountryIdAllowedValues } from '../helpers/get-country-allowed-values';
import { getOdooIndustryAllowedValues } from '../helpers/get-industry-allowed-values';
import { getOdooLangIdAllowedValues } from '../helpers/get-lang-allowed-values';
import { getOdooPartnerAllowedValues } from '../helpers/get-partner-allowed-values';
import { getOdooPartnerCategoryAllowedValues } from '../helpers/get-partner-category-allowed-values';
import { getOdooStateIdAllowedValues } from '../helpers/get-state-id-allowed-values';
import { getOdooUserIdAllowedValues } from '../helpers/get-user-allowed-values';
import {
  checkOdooWritableFields,
  getOdooActionError,
  resolveOdooPartnerTitleId,
} from '../helpers/records';
import { getOdooId, getOptionalOdooIds, getOptionalOdooId } from '../helpers/supply-chain';

const options = {
  partner_id: {
    type: 'integer',
    required: true,
    get_allowed_values: getOdooPartnerAllowedValues,
    allowed_values_creatable: true,
  },
  name: {
    type: 'string',
    required: false,
  },
  is_company: {
    type: 'bool',
    required: false,
  },
  contact_info: {
    type: {
      type: 'hash',
      fields: {
        email: {
          type: 'string',
        },
        phone: {
          type: 'string',
        },
        website: {
          type: 'string',
        },
        function: {
          type: 'string',
        },
        title: {
          type: 'string',
          allowed_values: [
            { value: 'mr', display_name: 'Mr.' },
            { value: 'mrs', display_name: 'Mrs.' },
            { value: 'ms', display_name: 'Ms.' },
            { value: 'dr', display_name: 'Dr.' },
            { value: 'prof', display_name: 'Prof.' },
          ],
        },
      },
    },
    required: false,
  },
  address_info: {
    type: {
      type: 'hash',
      fields: {
        street: {
          type: 'string',
        },
        street2: {
          type: 'string',
        },
        city: {
          type: 'string',
        },
        zip: {
          type: 'string',
        },
        country_id: {
          type: 'integer',
          get_allowed_values: getOdooCountryIdAllowedValues,
          on_change: ['refetch'],
        },
        state_id: {
          type: 'integer',
          allowed_values_creatable: true,
          get_allowed_values: getOdooStateIdAllowedValues,
        },
      },
    },
    required: false,
  },
  business_info: {
    type: {
      type: 'hash',
      fields: {
        vat: {
          type: 'string',
        },
        ref: {
          type: 'string',
        },
        industry_id: {
          type: 'integer',
          get_allowed_values: getOdooIndustryAllowedValues,
        },
      },
    },
    required: false,
  },
  relationship_info: {
    type: {
      type: 'hash',
      fields: {
        parent_id: {
          type: 'integer',
          allowed_values_creatable: true,
          get_allowed_values: getOdooPartnerAllowedValues,
        },
        user_id: {
          type: 'integer',
          allowed_values_creatable: true,
          get_allowed_values: getOdooUserIdAllowedValues,
        },
      },
    },
    required: false,
  },
  category_ids: {
    type: {
      type: 'list',
      element_type: 'integer',
    },
    element_allowed_values_creatable: true,
    get_element_allowed_values: getOdooPartnerCategoryAllowedValues,
    required: false,
  },
  active: {
    type: 'bool',
    required: false,
  },
  comment: {
    type: 'string',
    required: false,
  },
  lang: {
    type: 'string',
    required: false,
    get_allowed_values: getOdooLangIdAllowedValues,
  },
  tz: {
    type: 'string',
    required: false,
    allowed_values_creatable: true,
    allowed_values: [
      { value: 'UTC', display_name: 'UTC' },
      { value: 'US/Eastern', display_name: 'US/Eastern' },
      { value: 'US/Central', display_name: 'US/Central' },
      { value: 'US/Mountain', display_name: 'US/Mountain' },
      { value: 'US/Pacific', display_name: 'US/Pacific' },
      { value: 'Europe/London', display_name: 'Europe/London' },
      { value: 'Europe/Paris', display_name: 'Europe/Paris' },
      { value: 'Europe/Berlin', display_name: 'Europe/Berlin' },
      { value: 'Asia/Tokyo', display_name: 'Asia/Tokyo' },
      { value: 'Asia/Shanghai', display_name: 'Asia/Shanghai' },
      { value: 'Australia/Sydney', display_name: 'Australia/Sydney' },
    ],
  },
  image_1920: {
    type: 'string',
    required: false,
  },
} satisfies TQoreOptions;

const updatePartner = QoreAppCreator.createLocalizedAction<typeof options>({
  app: ODOO_APP_NAME,
  action: 'update_partner',
  action_code: EQoreAppActionCode.ACTION,
  options,
  api_function: async (obj, _opts, context) => {
    try {
      const { partner_id } = getQoreContextRequiredValues({
        context: { ...context, opts: obj },
        optionFields: ['partner_id'],
        ErrorClass: OdooError,
      });
      const partnerId = getOdooId(partner_id, 'partner_id');
      const connection = getOdooConnection(context);

      const partnerData: Record<string, unknown> = {};
      const normalizeRelational = (value: unknown): unknown =>
        value === null || value === false ? false : value;

      if (obj?.name !== undefined) partnerData.name = obj.name;
      if (obj?.is_company !== undefined) partnerData.is_company = obj.is_company;
      if (obj?.active !== undefined) partnerData.active = obj.active;
      if (obj?.comment !== undefined)
        partnerData.comment = obj.comment === null ? false : obj.comment;
      if (obj?.lang !== undefined) partnerData.lang = obj.lang === null ? false : obj.lang;
      if (obj?.tz !== undefined) partnerData.tz = obj.tz === null ? false : obj.tz;
      if (obj?.image_1920 !== undefined) {
        partnerData.image_1920 = obj.image_1920 === null ? false : obj.image_1920;
      }
      if (obj?.category_ids !== undefined) {
        const ids = getOptionalOdooIds(obj.category_ids, 'category_ids') ?? [];
        partnerData.category_id = [[6, 0, ids]];
      }

      const rawTitle = obj?.contact_info?.title;
      if (obj?.contact_info) {
        const { email, phone, website, function: jobFunction } = obj.contact_info;
        if (email !== undefined) partnerData.email = email === null ? false : email;
        if (phone !== undefined) partnerData.phone = phone === null ? false : phone;
        if (website !== undefined) partnerData.website = website === null ? false : website;
        if (jobFunction !== undefined) {
          partnerData.function = jobFunction === null ? false : jobFunction;
        }
        if (rawTitle !== undefined) partnerData.title = rawTitle;
      }

      if (obj?.address_info) {
        const { street, street2, city, zip, country_id, state_id } = obj.address_info;
        if (street !== undefined) partnerData.street = street === null ? false : street;
        if (street2 !== undefined) partnerData.street2 = street2 === null ? false : street2;
        if (city !== undefined) partnerData.city = city === null ? false : city;
        if (zip !== undefined) partnerData.zip = zip === null ? false : zip;
        if (country_id !== undefined) partnerData.country_id = normalizeRelational(country_id);
        if (state_id !== undefined) {
          partnerData.state_id =
            getOptionalOdooId(state_id, 'address_info.state_id') ?? normalizeRelational(state_id);
        }
      }

      if (obj?.business_info) {
        const { vat, ref, industry_id } = obj.business_info;
        if (vat !== undefined) partnerData.vat = vat === null ? false : vat;
        if (ref !== undefined) partnerData.ref = ref === null ? false : ref;
        if (industry_id !== undefined) partnerData.industry_id = normalizeRelational(industry_id);
      }

      if (obj?.relationship_info) {
        const { parent_id, user_id } = obj.relationship_info;
        if (parent_id !== undefined) {
          partnerData.parent_id =
            getOptionalOdooId(parent_id, 'relationship_info.parent_id') ??
            normalizeRelational(parent_id);
        }
        if (user_id !== undefined) {
          partnerData.user_id =
            getOptionalOdooId(user_id, 'relationship_info.user_id') ?? normalizeRelational(user_id);
        }
      }

      if (Object.keys(partnerData).length === 0) {
        throw new OdooError('at least one field to update must be provided');
      }

      const client = await createOdooClient(connection);
      await checkOdooWritableFields(client, 'res.partner', partnerData, {
        email: 'contact_info.email',
        phone: 'contact_info.phone',
        website: 'contact_info.website',
        function: 'contact_info.function',
        title: 'contact_info.title',
        street: 'address_info.street',
        street2: 'address_info.street2',
        city: 'address_info.city',
        zip: 'address_info.zip',
        country_id: 'address_info.country_id',
        state_id: 'address_info.state_id',
        vat: 'business_info.vat',
        ref: 'business_info.ref',
        industry_id: 'business_info.industry_id',
        parent_id: 'relationship_info.parent_id',
        user_id: 'relationship_info.user_id',
        category_id: 'category_ids',
      });

      if (rawTitle !== undefined) {
        partnerData.title = await resolveOdooPartnerTitleId(client, rawTitle);
      }

      const success = await client.update('res.partner', partnerId, partnerData);

      return {
        success,
        partner_id: partnerId,
      };
    } catch (error) {
      throw getOdooActionError('update partner', error);
    }
  },
  response_type: {
    type: 'hash',
    fields: {
      success: {
        type: 'bool',
      },
      partner_id: {
        type: 'integer',
      },
    },
  } satisfies TQoreResponseType,
});

export default updatePartner;
