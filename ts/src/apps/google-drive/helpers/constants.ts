import { drive } from '@googleapis/drive';
import { createGoogleClient } from '../../../global/google-client';

export const createGoogleDriveClient = (token: string) => {
  const auth = createGoogleClient(token);

  return drive({ version: 'v3', auth });
};
