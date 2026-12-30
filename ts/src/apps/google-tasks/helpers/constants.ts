import { tasks } from '@googleapis/tasks';
import { createGoogleClient } from '../../../global/google-client';
import { sendConfirmed } from '../../../global/helpers/google-write-once';

/** The largest page that Google Tasks lists. */
export const GOOGLE_TASKS_MAX_PAGE_SIZE = 100;

export const createGoogleTasksClient = (token: string) => {
  const auth = createGoogleClient(token);

  return tasks({
    version: 'v1',
    auth,
    adapter: sendConfirmed,
  });
};
