import {
  IQoreAllowedValue,
  QorusRequest,
  TCustomConnOptions,
  TQoreGetAllowedValuesFunction,
} from '@qoretechnologies/ts-toolkit';
import { apiPath } from '../../../global/helpers/path-id';

type THubspotObjectProperty = {
  name: 'string';
  label: 'string';
  description: 'string';
  [key: string]: any;
};

export type TFetchHubspotObjectPropertiesOptions = {
  token?: string;
  object?: string;
  filter?: {
    hasUniqueValue?: boolean;
  };
};

const mapHubspotObjectProperty = (property: THubspotObjectProperty): IQoreAllowedValue<string> => ({
  value: property.name,
  display_name: property.label,
  short_desc: property.description,
});

export const fetchHubspotObjectProperties = async (object: string, token: string) => {
  const response = await QorusRequest.get<{
    data: { results: THubspotObjectProperty[] };
  }>(
    {
      headers: {
        Authorization: `Bearer ${token}`,
      },
      path: `/crm/v3/properties/${object}`,
    },
    {
      url: `https://api.hubapi.com`,
      endpointId: 'Hubspot',
    }
  );

  const responseData = response?.data;

  if (!responseData || !responseData.results) {
    throw new Error('No data found for hubspot object properties');
  }

  return responseData.results;
};

export const fetchHubspotObjectPropertiesAllowedValues = async (
  options: TFetchHubspotObjectPropertiesOptions
): Promise<IQoreAllowedValue<string>[]> => {
  const token = options.token;
  const object = options.object;

  if (!token || !object) {
    throw new Error(`The token and object are required to fetch Hubspot object properties`);
  }

  let results = await fetchHubspotObjectProperties(object, token);

  if (options.filter) {
    const filter = options.filter;

    if (options.filter.hasUniqueValue !== undefined) {
      results = results.filter((property) => property.hasUniqueValue === filter.hasUniqueValue);
    }
  }

  return results.map(mapHubspotObjectProperty);
};

export const getHubspotCompanyPropertiesAllowedValues: TQoreGetAllowedValuesFunction<
  TCustomConnOptions,
  string
> = async (context): Promise<IQoreAllowedValue<string>[]> => {
  const token = context?.conn_opts?.token;

  return await fetchHubspotObjectPropertiesAllowedValues({ token, object: 'companies' });
};

export const getHubspotContactPropertiesAllowedValues: TQoreGetAllowedValuesFunction<
  TCustomConnOptions,
  string
> = async (context): Promise<IQoreAllowedValue<string>[]> => {
  const token = context?.conn_opts?.token;

  return await fetchHubspotObjectPropertiesAllowedValues({ token, object: 'contacts' });
};

export const getHubspotDealPropertiesAllowedValues: TQoreGetAllowedValuesFunction<
  TCustomConnOptions,
  string
> = async (context): Promise<IQoreAllowedValue<string>[]> => {
  const token = context?.conn_opts?.token;

  return await fetchHubspotObjectPropertiesAllowedValues({ token, object: 'deals' });
};

export const getHubspotLeadPropertiesAllowedValues: TQoreGetAllowedValuesFunction<
  TCustomConnOptions,
  string
> = async (context): Promise<IQoreAllowedValue<string>[]> => {
  const token = context?.conn_opts?.token;

  return await fetchHubspotObjectPropertiesAllowedValues({ token, object: 'leads' });
};

export const getHubspotProductPropertiesAllowedValues: TQoreGetAllowedValuesFunction<
  TCustomConnOptions,
  string
> = async (context): Promise<IQoreAllowedValue<string>[]> => {
  const token = context?.conn_opts?.token;

  return await fetchHubspotObjectPropertiesAllowedValues({ token, object: 'products' });
};

export const getHubspotTicketPropertiesAllowedValues: TQoreGetAllowedValuesFunction<
  TCustomConnOptions,
  string
> = async (context): Promise<IQoreAllowedValue<string>[]> => {
  const token = context?.conn_opts?.token;

  return await fetchHubspotObjectPropertiesAllowedValues({ token, object: 'tickets' });
};

export const getHubspotUserPropertiesAllowedValues: TQoreGetAllowedValuesFunction<
  TCustomConnOptions,
  string
> = async (context): Promise<IQoreAllowedValue<string>[]> => {
  const token = context?.conn_opts?.token;

  return await fetchHubspotObjectPropertiesAllowedValues({ token, object: 'users' });
};

export const getHubspotCustomObjectPropertiesAllowedValues: TQoreGetAllowedValuesFunction<
  TCustomConnOptions,
  string
> = async (context): Promise<IQoreAllowedValue<string>[]> => {
  const token = context?.conn_opts?.token;
  const object = context?.opts?.object || context?.opts?.objectType;

  return await fetchHubspotObjectPropertiesAllowedValues({ token, object });
};

export const getHubspotListObjectPropertiesAllowedValues: TQoreGetAllowedValuesFunction<
  TCustomConnOptions,
  string
> = async (context): Promise<IQoreAllowedValue<string>[]> => {
  const token = context?.conn_opts?.token;
  const listId = context?.opts?.listId;

  const listResponse = await QorusRequest.get<{
    data: { list: { objectTypeId: string } };
  }>(
    {
      headers: {
        Authorization: `Bearer ${token}`,
      },
      path: apiPath`/crm/v3/lists/${listId}`,
    },
    {
      endpointId: 'Hubspot',
      url: 'https://api.hubapi.com',
    }
  );

  const objectType = listResponse?.data?.list?.objectTypeId;

  return await fetchHubspotObjectPropertiesAllowedValues({ token, object: objectType });
};
