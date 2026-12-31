// Copyright 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT

import { EQoreAppActionCode, QoreAppCreator, TQoreOptions } from '@qoretechnologies/ts-toolkit';
import { IOdooClient } from '../client';
import { ODOO_APP_NAME, OdooError } from '../constants';
import { createOdooClient, getOdooConnection } from '../helpers/constants';
import { getOdooSaleOrderAllowedValues } from '../helpers/get-supply-chain-allowed-values';
import { getOdooActionError } from '../helpers/records';
import { getOdooId, getOdooSaleOrder, ODOO_SALE_ORDER_TYPE } from '../helpers/supply-chain';

const options = {
  sale_order_id: {
    type: 'integer',
    required: true,
    get_allowed_values: getOdooSaleOrderAllowedValues,
    allowed_values_creatable: true,
  },
} satisfies TQoreOptions;

/**
 * Confirms a quotation as a sales order, as Odoo's "Confirm" button does, and returns the order with its lines and
 * deliveries
 *
 * @throws OdooError when the order is not a quotation
 */
export const confirmOdooSaleOrder = async (client: IOdooClient, id: number) => {
  const order = await getOdooSaleOrder(client, id);
  if (order.state !== 'draft' && order.state !== 'sent') {
    throw new OdooError(
      `sales order ${order.name} cannot be confirmed: it is in state "${order.state}", not a quotation`
    );
  }
  await client.callMethod('sale.order', 'action_confirm', id);
  return getOdooSaleOrder(client, id);
};

const confirmSaleOrder = QoreAppCreator.createLocalizedAction<typeof options>({
  app: ODOO_APP_NAME,
  action: 'confirm_sale_order',
  action_code: EQoreAppActionCode.ACTION,
  options,
  api_function: async (obj, _opts, context) => {
    try {
      const id = getOdooId(obj?.sale_order_id, 'sale_order_id');
      const client = await createOdooClient(getOdooConnection(context));
      return await confirmOdooSaleOrder(client, id);
    } catch (error) {
      throw getOdooActionError('confirm the sales order', error);
    }
  },
  response_type: ODOO_SALE_ORDER_TYPE,
});

export default confirmSaleOrder;
