import { IQoreAllowedValue } from '@qoretechnologies/ts-toolkit';
import { readChoices } from '../../../global/helpers/choice-list';
import { createMicrosoftGraphClient } from '../../../global/helpers/microsoft-graph';

export const createActiveDirectoryClient = createMicrosoftGraphClient;

/** Reads the choices of a list, the newest entries first; the service asks for the header with every page */
export const readActiveDirectoryChoices = <Item>(
  token: string,
  list: string,
  path: string,
  toChoice: (item: Item) => IQoreAllowedValue<string>
) => {
  const client = createActiveDirectoryClient(token);

  return readChoices(
    `Active Directory, ${list}`,
    async (nextLink) => {
      const request = nextLink
        ? client.api(nextLink)
        : client.api(path).select('*').top(100).orderby('createdDateTime desc').count(true);
      const page = await request.headers({ ConsistencyLevel: 'eventual' }).get();

      return { items: page.value as Item[], next: page['@odata.nextLink'] };
    },
    toChoice
  );
};

export const getActiveDirectoryFilterString = (
  filter: { field: string; operator?: string; value: string } | undefined
) => {
  if (!filter?.field || !filter?.value) {
    return null;
  }

  const { field, operator = 'eq' } = filter;
  // a quote in the text is written twice
  const value = `${filter.value}`.replace(/'/g, "''");

  if (['eq', 'ne'].includes(operator)) {
    return `${field} ${operator} '${value}'`;
  }

  if (['startsWith', 'endsWith'].includes(operator)) {
    return `${operator}(${field}, '${value}')`;
  }

  return `${field} ${operator} '${value}'`;
};
