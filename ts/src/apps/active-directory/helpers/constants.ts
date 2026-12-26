import { createMicrosoftGraphClient } from '../../../global/helpers/microsoft-graph';

export const createActiveDirectoryClient = createMicrosoftGraphClient;

export const getActiveDirectoryFilterString = (
  filter: { field: string; operator?: string; value: string } | undefined
) => {
  if (!filter?.field || !filter?.value) {
    return null;
  }

  const { field, operator = 'eq', value } = filter;

  if (['eq', 'ne'].includes(operator)) {
    return `${field} ${operator} '${value}'`;
  }

  if (['startsWith', 'endsWith'].includes(operator)) {
    return `${operator}(${field}, '${value}')`;
  }

  return `${field} ${operator} '${value}'`;
};
