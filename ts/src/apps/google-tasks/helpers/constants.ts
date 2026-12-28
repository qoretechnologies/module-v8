import { tasks } from '@googleapis/tasks';
import { OAuth2Client } from 'google-auth-library';

/** The largest page that Google Tasks lists. */
export const GOOGLE_TASKS_MAX_PAGE_SIZE = 100;

export const createGoogleTasksClient = (token: string) => {
  const auth = new OAuth2Client();
  auth.setCredentials({ access_token: token });

  return tasks({
    version: 'v1',
    headers: {
      Authorization: `Bearer ${token}`,
    },
  });
};
