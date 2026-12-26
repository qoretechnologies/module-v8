import { docs } from '@googleapis/docs';
import { createGoogleClient } from '../../../global/google-client';
import { sendConfirmed } from '../../../global/helpers/google-write-once';

export const createGoogleDocsClient = (token: string) => {
  const auth = createGoogleClient(token);

  return docs({ version: 'v1', auth, adapter: sendConfirmed });
};
