import * as contentfulModule from 'contentful-management';

// Handle both ESM default import and CJS require
const contentful =
  (contentfulModule as unknown as { default?: typeof contentfulModule }).default ||
  contentfulModule;
import { getQoreContextRequiredValues } from '../../global/helpers';
import { encodePathId } from '../../global/helpers/path-id';
import { ContentfulError } from './constants';
import {
  checkRedirectedAnswer,
  getUnconfirmedError,
  isReadMethod,
  isUnconfirmedStatus,
  wasNeverSent,
} from '../../global/helpers/unconfirmed-request';

/**
 * The library repeats every request after a server error and after a missing answer.  It gives every outcome to this
 * function before it decides on that: the error thrown here ends a request that writes and that the service did not
 * confirm.  The library still repeats such a request after the status 429, and if its connection was never opened;
 * not if a redirect came before that, as the service then had the request.
 */
const stopUnconfirmedWrite = (outcome: any) => {
  if (!(outcome instanceof Error)) {
    return;
  }
  const { config, request, response } = outcome as any;
  if (isReadMethod(config?.method)) {
    return;
  }
  const status = response?.status;
  // the library follow-redirects sends the requests; the error has its request, or the last one that it sent
  const sender = request?._redirectable ?? request;
  const redirected = sender?._redirectCount > 0;
  if (redirected) {
    checkRedirectedAnswer(status, sender._options?.method);
  }
  if (status ? !isUnconfirmedStatus(status) : !redirected && wasNeverSent(outcome)) {
    return;
  }
  throw getUnconfirmedError(outcome, status, redirected);
};

/**
 * Creates a plain Contentful Management client with just the access token.
 * Use for operations that don't need a specific space (e.g., listing spaces).
 */
export const getContentfulClient = (context: Record<string, unknown> | undefined) => {
  const { token } = getQoreContextRequiredValues({
    context,
    connectionFields: ['token'],
    ErrorClass: ContentfulError,
  });

  return contentful.createClient(
    { accessToken: token, responseLogger: stopUnconfirmedWrite },
    { type: 'plain' }
  );
};

/**
 * Creates a plain Contentful Management client scoped to a specific space and environment.
 * Use for operations on entries, assets, content types, etc.
 */
export const getContentfulScopedClient = (
  context: Record<string, unknown> | undefined,
  spaceId: string,
  environmentId?: string
) => {
  const { token } = getQoreContextRequiredValues({
    context,
    connectionFields: ['token'],
    ErrorClass: ContentfulError,
  });

  return contentful.createClient(
    { accessToken: token, responseLogger: stopUnconfirmedWrite },
    {
      type: 'plain',
      defaults: {
        spaceId: encodePathId(spaceId, 'space_id', ContentfulError),
        environmentId: encodePathId(environmentId || 'master', 'environment_id', ContentfulError),
      },
    }
  );
};
