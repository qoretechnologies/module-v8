// Copyright 2026 Qore Technologies, s.r.o.
import {
  IQoreAllowedValue,
  TCustomConnOptions,
  TQoreGetAllowedValuesFunction,
} from '@qoretechnologies/ts-toolkit';
import { getGoogleAdsHeaders, sendGoogleAdsRequest } from '../client';

export const getGoogleAdsCustomerAllowedValues: TQoreGetAllowedValuesFunction<
  TCustomConnOptions,
  string
> = async (context) => {
  const token = (context as any)?.conn_opts?.token;
  const developerToken = (context as any)?.conn_opts?.developer_token;

  if (!token || !developerToken) {
    return [];
  }

  const { response, text } = await sendGoogleAdsRequest('customers:listAccessibleCustomers', {
    method: 'GET',
    headers: getGoogleAdsHeaders({
      token,
      developer_token: developerToken,
      login_customer_id: (context as any)?.conn_opts?.login_customer_id,
    }),
  });

  if (!response.ok) {
    throw new Error(`Google Ads customer lookup failed with HTTP ${response.status}`);
  }

  const data = JSON.parse(text);
  const resourceNames: string[] = data.resourceNames || [];

  return resourceNames.map((resourceName): IQoreAllowedValue<string> => {
    const customerId = resourceName.replace('customers/', '');
    return {
      value: customerId,
      display_name: customerId,
    };
  });
};
