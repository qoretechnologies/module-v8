import { youtube } from '@googleapis/youtube';
import { createGoogleClient } from '../../../global/google-client';
import { sendConfirmed } from '../../../global/helpers/google-write-once';

export const createYouTubeClient = (token: string) => {
  const auth = createGoogleClient(token);

  return youtube({
    version: 'v3',
    auth,
    adapter: sendConfirmed,
  });
};
