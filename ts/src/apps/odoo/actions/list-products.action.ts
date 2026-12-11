// Copyright 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT

import { EQoreAppActionCode, QoreAppCreator, TQoreOptions } from '@qoretechnologies/ts-toolkit';
import { ODOO_APP_NAME, OdooError } from '../constants';
import { createOdooClient, getOdooConnection } from '../helpers/constants';
import { getOdooActionError, searchOdooRecordsPaged } from '../helpers/records';
import { ODOO_FETCH_ALL_OPTION } from '../helpers/filters';
import {
  getOdooPaging,
  ODOO_PAGING_OPTIONS,
  ODOO_PRODUCT_FIELDS,
  ODOO_PRODUCT_TYPE,
} from '../helpers/supply-chain';

const options = {
  search: {
    type: 'string',
    required: false,
  },
  kind: {
    type: 'string',
    required: false,
    allowed_values: [
      { value: 'goods', display_name: 'Goods' },
      { value: 'service', display_name: 'Service' },
    ],
  },
  include_archived: {
    type: 'bool',
    required: false,
    default_value: false,
  },
  ...ODOO_PAGING_OPTIONS,
  fetch_all: ODOO_FETCH_ALL_OPTION,
} satisfies TQoreOptions;

/** Lists products (each variant of a product separately), by internal reference and name */
const listProducts = QoreAppCreator.createLocalizedAction<typeof options>({
  app: ODOO_APP_NAME,
  action: 'list_products',
  action_code: EQoreAppActionCode.ACTION,
  options,
  api_function: async (obj, _opts, context) => {
    try {
      const { limit, offset } = getOdooPaging(obj);
      if (obj?.kind && obj.kind !== 'goods' && obj.kind !== 'service') {
        throw new OdooError(
          `the "kind" option must be "goods" or "service"; got ${JSON.stringify(obj.kind)}`
        );
      }
      const domain: unknown[] = [
        ...(obj?.search
          ? [
              '|',
              '|',
              ['name', 'ilike', obj.search],
              ['default_code', 'ilike', obj.search],
              ['barcode', 'ilike', obj.search],
            ]
          : []),
        // goods are "consu" (with the "is_storable" flag in Odoo 18 and later), or "product" in Odoo 17
        ...(obj?.kind === 'goods' ? [['type', 'in', ['consu', 'product']]] : []),
        ...(obj?.kind === 'service' ? [['type', '=', 'service']] : []),
        ...(obj?.include_archived ? [['active', 'in', [true, false]]] : []),
      ];
      const client = await createOdooClient(getOdooConnection(context));
      return await searchOdooRecordsPaged(client, 'product.product', domain, ODOO_PRODUCT_FIELDS, {
        limit,
        offset,
        fetchAll: Boolean(obj?.fetch_all),
        order: 'default_code, name, id',
        ...(obj?.include_archived ? { context: { active_test: false } } : {}),
      });
    } catch (error) {
      throw getOdooActionError('list products', error);
    }
  },
  response_type: {
    type: 'list',
    element_type: ODOO_PRODUCT_TYPE,
  },
});

export default listProducts;
