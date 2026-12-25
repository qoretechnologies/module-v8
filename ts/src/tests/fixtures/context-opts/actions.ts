// Copyright 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT

// Actions for the check of action-context-opts-check.ts: those named bad* read an option value from the context's
// opts, which the module leaves empty for the call of an action; those named good* do not
import { getQoreContextRequiredValues } from '../../../global/helpers';

type TContext = { conn_opts?: Record<string, any>; opts?: Record<string, any> };

const readsOpts = (context: TContext) => context.opts?.name;

const readsOptsOfObject = ({ context }: { context: TContext }) => context.opts?.name;

const readsConnection = (context: TContext) => context.conn_opts?.token;

const needsOptions = (context: TContext) =>
  getQoreContextRequiredValues({ context, connectionFields: ['token'], optionFields: ['name'] });

export const badDirect = {
  api_function: async (_obj: Record<string, any>, _opts: unknown, context: TContext) =>
    context.opts?.name,
};

export const badElement = {
  api_function: async (_obj: Record<string, any>, _opts: unknown, context: TContext) =>
    context['opts']?.name,
};

export const badRequiredValues = {
  api_function: async (_obj: Record<string, any>, _opts: unknown, context: TContext) =>
    getQoreContextRequiredValues({ context, optionFields: ['name'] }),
};

export const badHelper = {
  api_function: async (_obj: Record<string, any>, _opts: unknown, context: TContext) =>
    readsOpts(context),
};

export const badHelperOfHelper = {
  api_function: async (_obj: Record<string, any>, _opts: unknown, context: TContext) =>
    needsOptions(context),
};

export const badHelperWithObject = {
  api_function: async (_obj: Record<string, any>, _opts: unknown, context: TContext) =>
    readsOptsOfObject({ context }),
};

export const badSpread = {
  api_function: async (_obj: Record<string, any>, _opts: unknown, context: TContext) =>
    readsOpts({ ...context }),
};

export const goodOwnOpts = {
  api_function: async (obj: Record<string, any>, _opts: unknown, context: TContext) => {
    readsOpts({ ...context, opts: obj });
    readsOptsOfObject({ context: { ...context, opts: obj } });
    return getQoreContextRequiredValues({
      context: { ...context, opts: obj },
      connectionFields: ['token'],
      optionFields: ['name'],
    });
  },
};

export const goodConnectionOnly = {
  api_function: async (obj: Record<string, any>, _opts: unknown, context: TContext) => {
    readsConnection(context);
    getQoreContextRequiredValues({ context, connectionFields: ['token'] });
    getQoreContextRequiredValues({ context, connectionFields: ['token'], optionFields: [] });
    return obj.name;
  },
};

// the context of another function than api_function has its opts
export const goodOtherFunction = {
  get_dynamic_response_type: async (context: TContext) => readsOpts(context),
  api_function: async (obj: Record<string, any>) => obj.name,
};
