import * as AzureDevOps from 'azure-devops-node-api';
import { WorkItem } from 'azure-devops-node-api/interfaces/WorkItemTrackingInterfaces';
import { omit } from 'lodash';
import { followRedirects } from './follow-redirects';

const USER_AGENT = {
  productName: 'qore',
  productVersion: '1',
  userAgent: 'qore-azure-devops/1',
};

/** The library makes a client of its own for each API: these are the ones that the app uses */
class AzureDevOpsClient extends AzureDevOps.WebApi {
  async getCoreApi(...args: Parameters<AzureDevOps.WebApi['getCoreApi']>) {
    return this.prepare(await super.getCoreApi(...args));
  }

  async getLocationsApi(...args: Parameters<AzureDevOps.WebApi['getLocationsApi']>) {
    return this.prepare(await super.getLocationsApi(...args));
  }

  async getWorkItemTrackingApi(...args: Parameters<AzureDevOps.WebApi['getWorkItemTrackingApi']>) {
    return this.prepare(await super.getWorkItemTrackingApi(...args));
  }

  private prepare<T extends { rest: AzureDevOps.WebApi['rest'] }>(api: T): T {
    followRedirects(api.rest.client);

    return api;
  }
}

export const createAzureDevOpsClient = (options: { organization: string; token: string }) => {
  const { organization, token } = options;
  const url = `https://dev.azure.com/${organization}`;
  const authHandler = AzureDevOps.getPersonalAccessTokenHandler(token);
  // without a user agent the package reads its own package.json for one, with a file access that a restricted program
  // does not have (qoretechnologies/qore#10359)
  const connection = new AzureDevOpsClient(url, authHandler, { allowRedirects: false }, USER_AGENT);
  followRedirects(connection.rest.client);

  return connection;
};

const userReferenceFields = ['System.CreatedBy', 'System.ChangedBy', 'System.AssignedTo'];

export const mapAzureDevOpsWorkItem = (item: WorkItem) => {
  const fields: Record<string, any> = {};

  for (const [key, value] of Object.entries(item.fields || {})) {
    const newKey = key.replace('System.', '');
    if (userReferenceFields.includes(key)) {
      fields[newKey] = omit(value, ['_links']);
    } else {
      fields[newKey] = value;
    }
  }

  return {
    id: item.id,
    url: item.url,
    ...fields,
  };
};
