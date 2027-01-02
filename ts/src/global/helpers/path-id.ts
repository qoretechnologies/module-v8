// Copyright 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT

type TPathIdErrorClass = new (message: string) => Error;

/** The check of checkPathId(); the label names the value in the error */
const checkId = (id: unknown, label: string, ErrorClass: TPathIdErrorClass): string => {
  const isText = typeof id === 'string' || typeof id === 'bigint' || Number.isFinite(id);
  const text = isText ? String(id) : '';

  if (!text.trim()) {
    throw new ErrorClass(`${label} needs an ID; it is empty`);
  }

  // a server or a proxy can decode these characters, and leave out ";" with the text after it and blanks, before it
  // resolves the parts "." and ".."
  const parts = text.replace(/%(?:2F|5C|2E|3B|20|09|0A|0D)/gi, decodeURIComponent).split(/[/\\]/);

  if (parts.some((part) => ['.', '..'].includes(part.split(';')[0].trim()))) {
    throw new ErrorClass(
      `${label} needs an ID; "${text}" ${parts.length > 1 ? 'has a part "." or ".."' : 'is not one'}`
    );
  }

  return text;
};

/** The encoding of encodePathId(); the label names the value in the error */
const encodeId = (id: unknown, label: string, ErrorClass: TPathIdErrorClass): string => {
  const text = checkId(id, label, ErrorClass).trim();

  try {
    return text
      .split(/(%[0-9a-f]{2})/i)
      .map((part, index) =>
        // every second part is an encoded character
        index % 2
          ? part
          : encodeURIComponent(part).replace(/%(?:3A|40|2C|3B|3D|2B|24|26)/g, decodeURIComponent)
      )
      .join('');
  } catch {
    // encodeURIComponent() refuses half of a surrogate pair
    throw new ErrorClass(`${label} has text that cannot be sent in an address`);
  }
};

/**
 * Checks an ID that chooses what a request changes, and returns it as text.
 *
 * An ID without any text, "." and ".." are refused: in the path of a request they lead to the address above the one of
 * the item, such as the address of the whole collection.  So is an ID with such a part between "/" or "\", also if these
 * characters are encoded, and also if ";" or blanks follow the dots; a text that is encoded twice is not decoded twice for
 * this check.  For IDs that a client library encodes itself; for a path that is built here, use encodePathId().
 *
 * @param id the ID that the caller gave
 * @param name the name of the option, for the error
 * @param ErrorClass the class of the error
 */
export const checkPathId = (
  id: unknown,
  name: string,
  ErrorClass: TPathIdErrorClass = Error
): string => checkId(id, `The option "${name}"`, ErrorClass);

/**
 * Checks an ID that a request has outside of its address, such as in its body, and returns it without the spaces around
 * it: the form of an ID that was typed is checked before the request, and the service answers whether it exists.
 *
 * What checkPathId() refuses is refused here too.  An ID in the address is written with apiPath`...` or encodePathId().
 *
 * @param id the ID that the caller gave
 * @param name the name of the option, for the error
 * @param ErrorClass the class of the error
 */
export const idText = (id: unknown, name: string, ErrorClass: TPathIdErrorClass = Error): string =>
  checkPathId(id, name, ErrorClass).trim();

/** The same for the ID of a field that is not required: there is none if the field is not set, or is empty */
export const optionalIdText = (
  id: unknown,
  name: string,
  ErrorClass: TPathIdErrorClass = Error
): string | undefined =>
  id === undefined || id === null || id === '' ? undefined : idText(id, name, ErrorClass);

/**
 * Checks the ID of a service whose IDs are whole numbers from 1 on, and returns it as a number.
 *
 * A text of digits is taken, too, as a template or a variable can give one.  For an ID in an address and in a body; the
 * service answers whether it exists.
 *
 * @param id the ID that the caller gave
 * @param name the name of the option, for the error
 * @param ErrorClass the class of the error
 */
export const idNumber = (
  id: unknown,
  name: string,
  ErrorClass: TPathIdErrorClass = Error
): number => {
  const number = typeof id === 'string' && /^\s*\d+\s*$/.test(id) ? Number(id) : id;

  if (typeof number !== 'number' || !Number.isSafeInteger(number) || number <= 0) {
    throw new ErrorClass(
      `The option "${name}" needs an ID, a whole number from 1 on; got ${JSON.stringify(id) ?? 'no value'}`
    );
  }

  return number;
};

/**
 * Returns an ID as one name in the path of a request.
 *
 * Characters that would change the address ("/", "?", "#", "\" and others) are encoded.  An ID that was already usable
 * gives the same request as without this function: characters that are allowed in a name of a path, such as "@" and
 * ":", stay as they are, a part that is encoded already ("%2F") is not encoded again, and spaces around the ID are left
 * out.  What checkPathId() refuses is refused here too.
 *
 * @param id the ID that the caller gave
 * @param name the name of the option, for the error
 * @param ErrorClass the class of the error
 */
export const encodePathId = (
  id: unknown,
  name: string,
  ErrorClass: TPathIdErrorClass = Error
): string => encodeId(id, `The option "${name}"`, ErrorClass);

/**
 * Checks a resource name such as "people/<ID>", which a client library puts into the address of a request as it is.
 *
 * Any other text would lead to another address.
 *
 * @param name the resource name that the caller gave
 * @param collection the part before the ID, such as "people"
 * @param option the name of the option, for the error
 * @param ErrorClass the class of the error
 */
export const checkResourceName = (
  name: unknown,
  collection: string,
  option: string,
  ErrorClass: TPathIdErrorClass = Error
): void => {
  const [found, id, ...rest] = typeof name === 'string' ? name.split('/') : [];

  if (found !== collection || !id || rest.length > 0 || !/^[\w-]+$/.test(id)) {
    throw new ErrorClass(
      `The option "${option}" needs a resource name such as "${collection}/<ID>"`
    );
  }
};

/** A value of apiPath() that is written as it is. */
class PathText {
  constructor(readonly text: string) {}
}

/**
 * Marks a value of apiPath() that is an address, or a part of one, and not an ID, such as the address of an API.
 *
 * Never use it for a value that a caller gives.
 */
export const rawPath = (text: string): PathText => new PathText(text);

/**
 * Marks a value of apiPath() that is made of names with "/" between them, such as "spaces/A/messages/B".
 *
 * Every name is encoded and checked as an ID.
 */
export const pathNames = (
  names: unknown,
  name = 'name',
  ErrorClass: TPathIdErrorClass = Error
): PathText => {
  const text = checkPathId(names, name, ErrorClass).trim();
  const parts = text.split('/');

  // a whole address ("https://...") has an empty name too
  if (parts.some((part) => !part.trim())) {
    throw new ErrorClass(
      `The option "${name}" needs names with one "/" between them and not a whole address; got ${JSON.stringify(text)}`
    );
  }

  return new PathText(parts.map((part) => encodePathId(part, name, ErrorClass)).join('/'));
};

/**
 * Makes the address of a request: apiPath`tasks/${taskId}/comments`.
 *
 * Every value is an ID and is sent as one name of the address, see encodePathId(); an empty value, "." and ".." are
 * errors.  Use rawPath() and pathNames() for the values that are not one ID, and write a query outside of it.
 * tests/api-path-guard.test.ts finds an address of an action that is made without it.
 */
export const apiPath = (fixed: TemplateStringsArray, ...values: unknown[]): string =>
  fixed.reduce((path, text, index) => {
    const value = values[index - 1];

    if (value instanceof PathText) {
      return `${path}${value.text}${text}`;
    }

    const label = `The value after "${fixed[index - 1]}" in the address`;

    return `${path}${encodeId(value, label, Error)}${text}`;
  });
