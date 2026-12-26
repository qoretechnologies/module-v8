import { tasks } from '@googleapis/tasks';
import { createGoogleClient } from '../../../global/google-client';
import { sendConfirmed } from '../../../global/helpers/google-write-once';

export const createGoogleTasksClient = (token: string) => {
  const auth = createGoogleClient(token);

  return tasks({
    version: 'v1',
    auth,
    adapter: sendConfirmed,
  });
};
