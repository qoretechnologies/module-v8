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
import {
  checkOdooWritableFields,
  getOdooActionError,
  resolveOdooPartnerTitleId,
} from '../helpers/records';
import { getOdooCountryIdAllowedValues } from '../helpers/get-country-allowed-values';
import { getOdooPartnerAllowedValues } from '../helpers/get-partner-allowed-values';
import { getOdooLangIdAllowedValues } from '../helpers/get-lang-allowed-values';
import { getOdooUserIdAllowedValues } from '../helpers/get-user-allowed-values';
import { getOdooStateIdAllowedValues } from '../helpers/get-state-id-allowed-values';
import { getOdooIndustryAllowedValues } from '../helpers/get-industry-allowed-values';
import { getOdooPartnerCategoryAllowedValues } from '../helpers/get-partner-category-allowed-values';
import { getOptionalOdooIds, getOptionalOdooId } from '../helpers/supply-chain';

const options = {
  name: {
    type: 'string',
    required: true,
  },
  is_company: {
    type: 'bool',
    required: false,
    default_value: false,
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
    default_value: true,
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

const createPartner = QoreAppCreator.createLocalizedAction<typeof options>({
  app: ODOO_APP_NAME,
  action: 'create_partner',
  action_code: EQoreAppActionCode.ACTION,
  options,
  api_function: async (obj, _opts, context) => {
    const { name } = getQoreContextRequiredValues({
      context: { ...context, opts: obj },
      optionFields: ['name'],
      ErrorClass: OdooError,
    });
    const parentId = getOptionalOdooId(
      obj?.relationship_info?.parent_id,
      'relationship_info.parent_id'
    );
    const userId = getOptionalOdooId(obj?.relationship_info?.user_id, 'relationship_info.user_id');
    const stateId = getOptionalOdooId(obj?.address_info?.state_id, 'address_info.state_id');
    const categoryIds = getOptionalOdooIds(obj?.category_ids, 'category_ids');
    const connection = getOdooConnection(context);

    try {
      const client = await createOdooClient(connection);

      const partnerData: Record<string, any> = {
        name,
        is_company: obj?.is_company ?? false,
        active: obj?.active ?? true,
      };

      if (obj?.comment) partnerData.comment = obj.comment;
      if (obj?.lang) partnerData.lang = obj.lang;
      if (obj?.tz) partnerData.tz = obj.tz;
      if (obj?.image_1920) partnerData.image_1920 = obj.image_1920;
      if (categoryIds) partnerData.category_id = [[6, 0, categoryIds]];

      if (obj?.contact_info) {
        const { email, phone, website, function: jobFunction, title } = obj.contact_info;
        if (email) partnerData.email = email;
        if (phone) partnerData.phone = phone;
        if (website) partnerData.website = website;
        if (jobFunction) partnerData.function = jobFunction;
        if (title) partnerData.title = title;
      }

      if (obj?.address_info) {
        const { street, street2, city, zip, country_id } = obj.address_info;
        if (street) partnerData.street = street;
        if (street2) partnerData.street2 = street2;
        if (city) partnerData.city = city;
        if (zip) partnerData.zip = zip;
        if (country_id) partnerData.country_id = country_id;
        if (stateId) partnerData.state_id = stateId;
      }

      if (obj?.business_info) {
        const { vat, ref, industry_id } = obj.business_info;
        if (vat) partnerData.vat = vat;
        if (ref) partnerData.ref = ref;
        if (industry_id) partnerData.industry_id = industry_id;
      }

      if (obj?.relationship_info) {
        if (parentId) partnerData.parent_id = parentId;
        if (userId) partnerData.user_id = userId;
      }

      if (partnerData.title !== undefined) {
        await checkOdooWritableFields(
          client,
          'res.partner',
          { title: partnerData.title },
          {
            title: 'contact_info.title',
          }
        );
        partnerData.title = await resolveOdooPartnerTitleId(client, partnerData.title);
      }

      const partnerId = await client.create('res.partner', partnerData);

      const createdPartner = await client.read('res.partner', partnerId, [
        'id',
        'name',
        'display_name',
        'email',
        'phone',
        'is_company',
        'create_date',
        'country_id',
        'state_id',
        'parent_id',
      ]);

      return {
        partner_id: partnerId,
        partner_data: createdPartner[0],
      };
    } catch (error) {
      throw getOdooActionError('create partner', error);
    }
  },
  response_type: {
    type: 'hash',
    fields: {
      partner_id: {
        type: 'integer',
      },
      partner_data: {
        type: {
          type: 'hash',
          fields: {
            id: { type: 'integer' },
            name: { type: 'string' },
            display_name: { type: 'string' },
            email: { type: 'string' },
            phone: { type: 'string' },
            is_company: { type: 'bool' },
            create_date: { type: 'string' },
            country_id: { type: 'list' },
            state_id: { type: 'list' },
            parent_id: { type: 'list' },
          },
        },
      },
    },
  } satisfies TQoreResponseType,
});

export default createPartner;
