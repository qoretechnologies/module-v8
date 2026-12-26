import { drive } from '@googleapis/drive';
import { createGoogleClient } from '../../../global/google-client';
import { sendConfirmed } from '../../../global/helpers/google-write-once';

export const createGoogleDriveClient = (token: string) => {
  const auth = createGoogleClient(token);

  return drive({ version: 'v3', auth, adapter: sendConfirmed });
};
