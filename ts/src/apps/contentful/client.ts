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
  findWriteError,
  getUnconfirmedError,
  isReadMethod,
  isUnconfirmedStatus,
  UnconfirmedRequestError,
  wasNeverSent,
} from '../../global/helpers/unconfirmed-request';
import { getNextHop, MAX_REDIRECTS } from '../../global/helpers/redirected-write';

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
  const ended = findWriteError(outcome);
  if (ended) {
    throw ended;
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
 * The library follows a redirect to another host, too, without the login but with the body.  A request that writes ends
 * there.
 */
const endAtOtherHost = <T extends { baseURL?: string; method?: string }>(config: T): T => {
  const { baseURL, method = 'get' } = config;
  if (isReadMethod(method)) {
    return config;
  }
  // all requests before the redirect went to the host of the first one
  const first = { url: new URL(baseURL!), method, headers: new Headers(), body: undefined };

  return Object.assign(config, {
    maxRedirects: MAX_REDIRECTS,
    beforeRedirect: ({ href }: { href: string }, { statusCode }: { statusCode: number }) => {
      if (!getNextHop({ status: statusCode, headers: new Headers({ location: href }) }, first)) {
        throw new UnconfirmedRequestError(statusCode);
      }
    },
  });
};

const REQUESTS = { responseLogger: stopUnconfirmedWrite, onBeforeRequest: endAtOtherHost };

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
    { accessToken: token, ...REQUESTS },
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
    { accessToken: token, ...REQUESTS },
    {
      type: 'plain',
      defaults: {
        spaceId: encodePathId(spaceId, 'space_id', ContentfulError),
        environmentId: encodePathId(environmentId || 'master', 'environment_id', ContentfulError),
      },
    }
  );
};
