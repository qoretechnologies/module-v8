// Copyright 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT

import { TQoreResponseType } from '@qoretechnologies/ts-toolkit';
import { IOdooClient } from '../client';
import {
  getOdooReferenceId,
  readOdooRecords,
  searchOdooRecordsPaged,
  TOdooRecord,
  TOdooReference,
} from './records';
import { getOdooId, ODOO_REFERENCE_TYPE } from './supply-chain';

const reference = { type: ODOO_REFERENCE_TYPE } as const;

export const ODOO_PARTNER_BANK_FIELDS = [
  'id',
  'acc_number',
  'sanitized_acc_number',
  'acc_holder_name',
  'partner_id',
  'bank_id',
  'bank_bic',
  'currency_id',
  'company_id',
  'allow_out_payment',
  'active',
  'sequence',
  'create_date',
  'write_date',
] as const;

const ODOO_BANK_FIELDS = ['id', 'name', 'bic', 'country'] as const;

export const ODOO_PARTNER_BANK_ACCOUNT_TYPE = {
  type: 'hash',
  fields: {
    id: { type: 'integer' },
    acc_number: { type: 'string' },
    sanitized_acc_number: { type: 'string' },
    acc_holder_name: { type: 'string' },
    partner_id: reference,
    bank_id: reference,
    bank_bic: { type: 'string' },
    bank_country_id: reference,
    currency_id: reference,
    company_id: reference,
    allow_out_payment: { type: 'bool' },
    active: { type: 'bool' },
    sequence: { type: 'integer' },
    create_date: { type: 'string' },
    write_date: { type: 'string' },
  },
} as const satisfies TQoreResponseType;

export type TOdooPartnerBankAccount = TOdooRecord & {
  acc_number?: string | null;
  sanitized_acc_number?: string | null;
  acc_holder_name?: string | null;
  partner_id?: TOdooReference | null;
  bank_id?: TOdooReference | null;
  bank_bic?: string | null;
  bank_country_id?: TOdooReference | null;
  currency_id?: TOdooReference | null;
  company_id?: TOdooReference | null;
  allow_out_payment?: boolean;
  active?: boolean;
  sequence?: number;
  create_date?: string | null;
  write_date?: string | null;
};

/**
 * Lists partner bank accounts (`res.partner.bank`) and enriches each account that references a `res.bank`
 * record with `bank_country_id` (and `bank_bic` if not already present on `res.partner.bank`).
 */
export const listOdooPartnerBankAccounts = async (
  client: IOdooClient,
  options: {
    partnerId?: number;
    partnerIds?: number[];
    includeArchived?: boolean;
    limit?: number;
    offset?: number;
    fetchAll?: boolean;
  } = {}
): Promise<TOdooPartnerBankAccount[]> => {
  const {
    partnerId,
    partnerIds,
    includeArchived = false,
    limit = 50,
    offset = 0,
    fetchAll = false,
  } = options;

  const domain: unknown[] = [];
  if (partnerId !== undefined && partnerId !== null) {
    domain.push(['partner_id', '=', getOdooId(partnerId, 'partner_id')]);
  }
  if (partnerIds !== undefined && partnerIds !== null) {
    const validatedIds = partnerIds.map((id) => getOdooId(id, 'partner_ids'));
    domain.push(['partner_id', 'in', validatedIds]);
  }

  const accounts = await searchOdooRecordsPaged<TOdooPartnerBankAccount>(
    client,
    'res.partner.bank',
    domain,
    ODOO_PARTNER_BANK_FIELDS,
    {
      limit,
      offset,
      fetchAll,
      order: 'sequence asc, id asc',
      ...(includeArchived ? { context: { active_test: false } } : {}),
    }
  );

  const uniqueBankIds = Array.from(
    new Set(
      accounts
        .map((account) => getOdooReferenceId(account.bank_id))
        .filter((id): id is number => id !== undefined)
    )
  );

  const banksById = new Map<number, TOdooRecord>();
  if (uniqueBankIds.length > 0) {
    const banks = await readOdooRecords(client, 'res.bank', uniqueBankIds, ODOO_BANK_FIELDS);
    for (const bank of banks) {
      banksById.set(bank.id, bank);
    }
  }

  return accounts.map((account) => {
    const bankId = getOdooReferenceId(account.bank_id);
    const bank = bankId !== undefined ? banksById.get(bankId) : undefined;
    return {
      ...account,
      bank_bic: account.bank_bic ?? bank?.bic ?? null,
      bank_country_id: (bank?.country as TOdooReference | null) ?? null,
    };
  });
};
