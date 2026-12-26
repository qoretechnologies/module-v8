import { tasks } from '@googleapis/tasks';
import { createGoogleClient } from '../../../global/google-client';

export const createGoogleTasksClient = (token: string) => {
  const auth = createGoogleClient(token);

  return tasks({
    version: 'v1',
    auth,
  });
};
