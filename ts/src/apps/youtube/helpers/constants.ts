import { youtube } from '@googleapis/youtube';
import { createGoogleClient } from '../../../global/google-client';

export const createYouTubeClient = (token: string) => {
  const auth = createGoogleClient(token);

  return youtube({
    version: 'v3',
    auth,
  });
};
