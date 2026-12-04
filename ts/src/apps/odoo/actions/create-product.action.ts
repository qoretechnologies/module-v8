// Copyright 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT

import { EQoreAppActionCode, QoreAppCreator, TQoreOptions } from '@qoretechnologies/ts-toolkit';
import { ODOO_APP_NAME, OdooError } from '../constants';
import { createOdooClient, getOdooConnection } from '../helpers/constants';
import { getOdooActionError, getOdooFieldDefinitions, getOdooRecord } from '../helpers/records';
import {
  getOdooProductTypeValues,
  getOdooQuantity,
  ODOO_PRODUCT_FIELDS,
  ODOO_PRODUCT_TYPE,
} from '../helpers/supply-chain';

const options = {
  name: {
    type: 'string',
    required: true,
  },
  kind: {
    type: 'string',
    required: false,
    default_value: 'goods',
    allowed_values: [
      { value: 'goods', display_name: 'Goods' },
      { value: 'service', display_name: 'Service' },
    ],
  },
  track_inventory: {
    type: 'bool',
    required: false,
    default_value: true,
  },
  default_code: {
    type: 'string',
    required: false,
  },
  barcode: {
    type: 'string',
    required: false,
  },
  list_price: {
    type: 'float',
    required: false,
  },
  standard_price: {
    type: 'float',
    required: false,
  },
  sale_ok: {
    type: 'bool',
    required: false,
    default_value: true,
  },
  purchase_ok: {
    type: 'bool',
    required: false,
    default_value: true,
  },
} satisfies TQoreOptions;

/** Creates a product (with one variant) */
const createProduct = QoreAppCreator.createLocalizedAction<typeof options>({
  app: ODOO_APP_NAME,
  action: 'create_product',
  action_code: EQoreAppActionCode.ACTION,
  options,
  api_function: async (obj, _opts, context) => {
    try {
      const name = typeof obj?.name === 'string' ? obj.name.trim() : '';
      if (!name) {
        throw new OdooError('the "name" option is required: enter the name of the product');
      }
      const kind = obj?.kind ?? 'goods';
      if (kind !== 'goods' && kind !== 'service') {
        throw new OdooError(
          `the "kind" option must be "goods" or "service"; got ${JSON.stringify(kind)}`
        );
      }
      const client = await createOdooClient(getOdooConnection(context));
      const definitions = await getOdooFieldDefinitions(client, 'product.product');
      const id = await client.create('product.product', {
        name,
        ...getOdooProductTypeValues(
          definitions,
          kind,
          kind === 'goods' && obj?.track_inventory !== false
        ),
        ...(obj?.default_code ? { default_code: obj.default_code } : {}),
        ...(obj?.barcode ? { barcode: obj.barcode } : {}),
        ...(obj?.list_price !== undefined && obj?.list_price !== null
          ? { list_price: getOdooQuantity(obj.list_price, 'list_price', true) }
          : {}),
        ...(obj?.standard_price !== undefined && obj?.standard_price !== null
          ? { standard_price: getOdooQuantity(obj.standard_price, 'standard_price', true) }
          : {}),
        sale_ok: obj?.sale_ok !== false,
        purchase_ok: obj?.purchase_ok !== false,
      });
      return await getOdooRecord(client, 'product.product', id, ODOO_PRODUCT_FIELDS, 'product');
    } catch (error) {
      throw getOdooActionError('create the product', error);
    }
  },
  response_type: ODOO_PRODUCT_TYPE,
});

export default createProduct;
