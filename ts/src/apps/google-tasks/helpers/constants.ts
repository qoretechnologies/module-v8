import { tasks } from '@googleapis/tasks';
import { OAuth2Client } from 'google-auth-library';
import { sendConfirmed } from '../../../global/helpers/google-write-once';

export const createGoogleTasksClient = (token: string) => {
  const auth = new OAuth2Client();
  auth.setCredentials({ access_token: token });

  return tasks({
    version: 'v1',
    adapter: sendConfirmed,
    headers: {
      Authorization: `Bearer ${token}`,
    },
  });
};
