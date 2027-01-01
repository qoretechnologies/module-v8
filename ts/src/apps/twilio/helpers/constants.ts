import Twilio, { Twilio as TwilioType } from 'twilio';
import { nextListPosition } from '../../../global/helpers/list-position';
// The client loads the code of an API when it is first used.  A workspace's program loads no file once an action runs,
// so the APIs that the app uses are loaded with the app
import 'twilio/lib/rest/Api';
import 'twilio/lib/rest/Messaging';
import 'twilio/lib/rest/Studio';

/** The most resources on a page of a listing. */
export const TWILIO_MAX_PAGE_SIZE = 1000;

const formatResponse = (response: any) => {
  return JSON.parse(JSON.stringify(response));
};

export const createTwilioClient = (accountSid: string, token: string): TwilioType => {
  const client = Twilio(accountSid, token, { autoRetry: true, maxRetries: 3 });

  const proxyCache = new WeakMap();

  const createProxy = (target: any): any => {
    // Return cached proxy if we've already wrapped this object
    if (proxyCache.has(target)) {
      return proxyCache.get(target);
    }

    const proxy = new Proxy(target, {
      get(target, prop) {
        // Use Reflect.get to properly handle prototype chain and getters
        const orig = Reflect.get(target, prop, target);

        if (orig === undefined || orig === null) {
          return orig;
        }

        // Handle functions that may also have properties (like client.calls)
        if (typeof orig === 'function') {
          // Check if this function has custom properties (Twilio pattern)
          const ownProps = Object.getOwnPropertyNames(orig);
          const hasCustomProps = ownProps.some(
            (p) => !['length', 'name', 'arguments', 'caller', 'prototype'].includes(p)
          );

          if (hasCustomProps) {
            // This is a function with properties (like client.calls)
            // Proxy it to handle both function calls and property access
            return createProxy(orig);
          }

          // Regular function - wrap to format Promise results
          const boundFn = orig.bind(target);
          return (...args: any[]) => {
            const result = boundFn(...args);
            if (result && typeof result.then === 'function') {
              return result.then(formatResponse);
            }
            return result;
          };
        }

        // If it's an object, recursively proxy it
        if (typeof orig === 'object') {
          return createProxy(orig);
        }

        return orig;
      },

      // Handle function invocation when the target itself is a function
      apply(target, thisArg, args) {
        const result: any = Reflect.apply(target, thisArg, args);
        if (result && typeof result.then === 'function') {
          return result.then(formatResponse);
        }
        return result;
      },
    });

    proxyCache.set(target, proxy);
    return proxy;
  };

  return createProxy(client) as TwilioType;
};

type TTwilioPage<Item> = {
  instances: Item[];
  nextPageUrl?: string;
};

/**
 * Reads a list page by page as list() of the library does, but ends with an error when a page names a next page that an
 * earlier page named already.  The client above gives a page without its methods, so the next one is read by its
 * address.
 */
export const listTwilioItems = async <
  Item,
  Params extends { limit?: number; pageSize?: number } = { limit?: number; pageSize?: number },
>(
  resource: {
    page(params?: any): Promise<TTwilioPage<Item>>;
    getPage(url: string): Promise<TTwilioPage<Item>>;
  },
  list: string,
  params: Params
): Promise<Item[]> => {
  const { limit, ...query } = params;
  if (limit !== undefined && !(Number.isFinite(limit) && limit > 0)) {
    throw new TypeError('Parameter limit must be a positive integer');
  }

  const items: Item[] = [];
  const seen = new Set<string>();
  const pageSize = query.pageSize ?? limit;
  let page = await resource.page({
    ...query,
    ...(pageSize !== undefined && { pageSize }),
  });

  items.push(...page.instances);

  while (page.nextPageUrl && (limit === undefined || items.length < limit)) {
    page = await resource.getPage(
      nextListPosition(page.nextPageUrl, seen, `Twilio, ${list}`, page.instances.length)
    );
    items.push(...page.instances);
  }

  return items.slice(0, limit);
};
