import fs from 'fs';
import { createAzureDevOpsClient } from '../apps/azure-devops/helpers/constants';

// a tenant's program has no file access when an action runs (qoretechnologies/qore#10359)
describe('Azure DevOps client', () => {
  afterEach(() => jest.restoreAllMocks());

  it('is created without reading a file', () => {
    const exists = jest.spyOn(fs, 'existsSync');
    const read = jest.spyOn(fs, 'readFileSync');
    const client = createAzureDevOpsClient({ organization: 'acme', token: 'invented' });
    const paths = [...exists.mock.calls, ...read.mock.calls].map(([path]) => String(path));

    expect(paths.filter((path) => path.includes('azure-devops-node-api'))).toEqual([]);
    expect(client.serverUrl).toBe('https://dev.azure.com/acme');
    expect(client.userAgent).toBe('qore-azure-devops/1');
  });
});
