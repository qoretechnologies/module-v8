import { youtube } from '@googleapis/youtube';
import { OAuth2Client } from 'google-auth-library';
import { sendConfirmed } from '../../../global/helpers/google-write-once';

export const createYouTubeClient = (token: string) => {
  const auth = new OAuth2Client();
  auth.setCredentials({ access_token: token });

  return youtube({
    version: 'v3',
    adapter: sendConfirmed,
    headers: {
      Authorization: `Bearer ${token}`,
    },
  });
};
