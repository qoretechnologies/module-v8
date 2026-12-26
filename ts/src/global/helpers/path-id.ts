// Copyright 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT

type TPathIdErrorClass = new (message: string) => Error;

/**
 * Checks an ID that chooses what a request changes, and returns it as text.
 *
 * An ID without any text, "." and ".." are refused: in the path of a request they lead to the address above the one of
 * the item, such as the address of the whole collection.  For IDs that a client library encodes itself.
 *
 * @param id the ID that the caller gave
 * @param name the name of the option, for the error
 * @param ErrorClass the class of the error
 */
export const checkPathId = (
  id: unknown,
  name: string,
  ErrorClass: TPathIdErrorClass = Error
): string => {
  const isText = typeof id === 'string' || typeof id === 'bigint' || Number.isFinite(id);
  const text = isText ? String(id) : '';

  if (!text.trim()) {
    throw new ErrorClass(`The option "${name}" needs an ID; it is empty`);
  }

  if (['.', '..'].includes(text.trim())) {
    throw new ErrorClass(`The option "${name}" needs an ID; "${text}" is not one`);
  }

  return text;
};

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
