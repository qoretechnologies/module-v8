// Copyright 2026 Qore Technologies, s.r.o.
import { TQoreAppActionFunctionContext } from '@qoretechnologies/ts-toolkit';
import { getQoreContextRequiredValues } from '../../../global/helpers';
import { GoogleAdsCustomer } from '../client';
import { GOOGLE_ADS_CONN_OPTIONS, GoogleAdsError } from '../constants';
import { getGoogleAdsCustomerAllowedValues } from './get-customer-allowed-values';
import { checkGoogleAdsIds } from './typed-id';

/** Convert a dollar amount to micros (multiply by 1,000,000) */
export const toMicros = (amount: number): number => Math.round(amount * 1_000_000);

/** Convert micros to a dollar amount (divide by 1,000,000) */
export const fromMicros = (micros: number | string): number => Number(micros) / 1_000_000;

/** Returns the text of an error; the client's errors have the API's own texts */
export const getGoogleAdsErrorMessage = (error: unknown): string => {
  if (error instanceof Error) {
    return error.message;
  }
  return String(error);
};

/** Returns a client for the customer account and the connection of the context */
export const getGoogleAdsCustomerFromContext = (
  context: TQoreAppActionFunctionContext<typeof GOOGLE_ADS_CONN_OPTIONS>,
  optionFields: string[] = []
) => {
  const values = getQoreContextRequiredValues<{
    token: string;
    customer_id: string;
  }>({
    context,
    connectionFields: ['token'],
    optionFields: ['customer_id', ...optionFields],
    ErrorClass: GoogleAdsError,
  });

  // before any request, also of an action that sends the ID only in a later one
  checkGoogleAdsIds(context.opts);

  const customer = new GoogleAdsCustomer({
    ...values,
    // optional, so they are not among the required values
    developer_token: context.conn_opts?.developer_token,
    login_customer_id: context.conn_opts?.login_customer_id,
  });

  return { customer, ...values };
};

/** Shared customer_id option definition used by all actions and triggers */
export const CUSTOMER_ID_OPTION = {
  customer_id: {
    type: 'string' as const,
    required: true,
    get_allowed_values: getGoogleAdsCustomerAllowedValues,
    on_change: ['refetch' as const],
  },
};
