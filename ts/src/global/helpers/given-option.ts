// Copyright 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT

type TOptionErrorClass = new (message: string) => Error;

/** null, a text without any character but spaces, an empty list and an empty hash; a date is a value */
const isEmpty = (value: unknown): boolean =>
  value === null ||
  (typeof value === 'string' && !value.trim()) ||
  (typeof value === 'object' &&
    Object.prototype.toString.call(value) !== '[object Date]' &&
    !Object.keys(value).length);

/**
 * Returns an option that chooses what an action changes, or undefined if it is left out.
 *
 * An option that is given without a value is an error: the value can have been lost before the call, and the action would
 * do what it does without the option, which can be more than what was meant, or in another place.
 *
 * Such an option must not be "preselected" without a default: a form then gives it without a value if nobody touches it.
 *
 * @param options the options of the action
 * @param name the name of the option
 * @param without what the action does without the option, for the error: "remove the option to ..."
 * @param ErrorClass the class of the error
 * @param valueName what the option needs, for the error
 */
export const getGivenOption = <T extends object, K extends keyof T & string>(
  options: T | undefined,
  name: K,
  without: string,
  ErrorClass: TOptionErrorClass = Error,
  valueName = 'a value'
): Exclude<T[K], null> | undefined => {
  const value = options?.[name];

  if (value !== undefined && isEmpty(value)) {
    throw new ErrorClass(
      `The option "${name}" is given without a value; remove the option to ${without}, or give ${valueName}`
    );
  }

  return value as Exclude<T[K], null> | undefined;
};
