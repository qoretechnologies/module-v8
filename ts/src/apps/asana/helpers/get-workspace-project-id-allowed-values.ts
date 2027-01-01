import {
  IQoreAllowedValue,
  QorusRequest,
  TCustomConnOptions,
  TQoreGetAllowedValuesFunction,
} from '@qoretechnologies/ts-toolkit';
import { readChoices } from '../../../global/helpers/choice-list';
import { apiPath } from '../../../global/helpers/path-id';

export const getAsanaWorkspaceProjectIdAllowedValues: TQoreGetAllowedValuesFunction<
  TCustomConnOptions,
  string
> = async (context): Promise<IQoreAllowedValue<string>[]> => {
  const token = context?.conn_opts?.token;

  if (!token) {
    throw new Error('Token is required to get Asana projects allowed values');
  }

  const workspace = context?.opts?.workspace;

  if (!workspace) {
    throw new Error('Workspace is required to get Asana projects allowed values');
  }

  return await readChoices(
    'Asana, projects of a workspace',
    async (offset) => {
      const { data } = await QorusRequest.get<any>(
        {
          headers: {
            Authorization: `Bearer ${token}`,
          },
          path: apiPath`/api/1.0/workspaces/${workspace}/projects`,
          params: {
            limit: '100',
            ...(offset && { offset }),
          },
        },
        { url: `https://app.asana.com`, endpointId: 'Asana' }
      );

      return { items: data.data, next: data.next_page?.offset };
    },
    (item: any) => ({
      value: item.gid,
      display_name: item.name,
      short_desc: item.gid,
    })
  );
};
