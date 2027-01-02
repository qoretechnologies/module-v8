import { QorusRequest, TCustomConnOptions } from '@qoretechnologies/ts-toolkit';
import { IQoreAllowedValue, TQoreGetAllowedValuesFunction } from '@qoretechnologies/ts-toolkit';
import { readChoices } from '../../../global/helpers/choice-list';
import { idText } from '../../../global/helpers/path-id';
import { AsanaError } from './record-based/constants';

export const getAsanaTaskIdAllowedValues: TQoreGetAllowedValuesFunction<
  TCustomConnOptions,
  string
> = async (context): Promise<IQoreAllowedValue<string>[]> => {
  const token = context?.conn_opts?.token;

  if (!token) {
    throw new Error('Token is required to get Asana tasks allowed values');
  }

  const project = context?.opts?.project;

  if (!project) {
    throw new Error('Project is required to get Asana tasks allowed values');
  }

  return await readChoices(
    'Asana, tasks of a project',
    async (offset) => {
      const { data } = await QorusRequest.get<any>(
        {
          headers: {
            Authorization: `Bearer ${token}`,
          },
          path: '/api/1.0/tasks',
          params: {
            project: idText(project, 'project', AsanaError),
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
