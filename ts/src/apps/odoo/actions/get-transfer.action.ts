// Copyright 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT

import { EQoreAppActionCode, QoreAppCreator, TQoreOptions } from '@qoretechnologies/ts-toolkit';
import { ODOO_APP_NAME } from '../constants';
import { createOdooClient, getOdooConnection } from '../helpers/constants';
import { getOdooTransferAllowedValues } from '../helpers/get-supply-chain-allowed-values';
import { getOdooActionError } from '../helpers/records';
import { getOdooId, getOdooTransfer, ODOO_TRANSFER_WITH_MOVES_TYPE } from '../helpers/supply-chain';

const options = {
  transfer_id: {
    type: 'integer',
    required: true,
    get_allowed_values: getOdooTransferAllowedValues,
    allowed_values_creatable: true,
  },
} satisfies TQoreOptions;

/** Returns a transfer with its stock moves: the products, the quantities to move and the quantities moved */
const getTransfer = QoreAppCreator.createLocalizedAction<typeof options>({
  app: ODOO_APP_NAME,
  action: 'get_transfer',
  action_code: EQoreAppActionCode.ACTION,
  options,
  api_function: async (obj, _opts, context) => {
    try {
      const id = getOdooId(obj?.transfer_id, 'transfer_id');
      const client = await createOdooClient(getOdooConnection(context));
      return await getOdooTransfer(client, id);
    } catch (error) {
      throw getOdooActionError('get the transfer', error);
    }
  },
  response_type: ODOO_TRANSFER_WITH_MOVES_TYPE,
});

export default getTransfer;
