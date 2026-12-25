// Copyright 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT

/**
 * File Categories Helper
 *
 * Fetches and caches file categories from BambooHR.
 * Used for allowed values in file upload actions.
 *
 * Note: BambooHR doesn't have separate category endpoints.
 * Categories are extracted from the files/view endpoints.
 *
 * @see https://documentation.bamboohr.com/reference/list-company-files-and-categories
 * @see https://documentation.bamboohr.com/reference/list-employee-files
 */

import { IQoreAllowedValue } from '@qoretechnologies/ts-toolkit';
import { bambooHRClient } from '../client';
import {
  IBambooHRCompanyFilesResponse,
  IBambooHRConnectionOptions,
  IBambooHREmployeeFilesResponse,
  IBambooHRFileCategory,
} from '../types';
import { BambooHRConnectionCache } from './connection-cache';

// Cache for the employee file categories of each connection, by employee
const employeeCategoriesCache = new BambooHRConnectionCache<IBambooHRFileCategory[]>();
// Cache for the company file categories of each connection
const companyCategoriesCache = new BambooHRConnectionCache<IBambooHRFileCategory[]>();

/**
 * Clear the file categories cache. Useful for testing.
 */
export const clearFileCategoriesCache = (): void => {
  employeeCategoriesCache.clear();
  companyCategoriesCache.clear();
};

/**
 * Get employee file categories from BambooHR.
 * Categories are extracted from the employee files endpoint.
 * Results are cached for 5 minutes.
 *
 * @param connectionOptions - Connection options with token and company_domain
 * @param employeeId - Employee ID to fetch categories for (required)
 */
export const getEmployeeFileCategories = async (
  connectionOptions: IBambooHRConnectionOptions,
  employeeId: string
): Promise<IBambooHRFileCategory[]> =>
  employeeCategoriesCache.get(
    connectionOptions,
    async () => {
      // Fetch from files/view endpoint and extract categories
      const response = await bambooHRClient.get<IBambooHREmployeeFilesResponse>(
        `employees/${employeeId}/files/view/`,
        {
          token: connectionOptions.token,
          connectionOptions: { company_domain: connectionOptions.company_domain },
        }
      );

      return (response?.categories || []).map(({ id, name }) => ({ id, name }));
    },
    employeeId
  );

/**
 * Get company file categories from BambooHR.
 * Categories are extracted from the company files endpoint.
 * Results are cached for 5 minutes.
 */
export const getCompanyFileCategories = async (
  connectionOptions: IBambooHRConnectionOptions
): Promise<IBambooHRFileCategory[]> =>
  companyCategoriesCache.get(connectionOptions, async () => {
    // Fetch from files/view endpoint and extract categories
    const response = await bambooHRClient.get<IBambooHRCompanyFilesResponse>('files/view/', {
      token: connectionOptions.token,
      connectionOptions: { company_domain: connectionOptions.company_domain },
    });

    return (response?.categories || []).map(({ id, name }) => ({ id, name }));
  });

/**
 * Get employee file categories as allowed values for action options.
 * Requires employee_id to be set in context.opts.
 */
export const getEmployeeFileCategoriesAllowedValues = async (
  context: Record<string, unknown>
): Promise<IQoreAllowedValue<string>[]> => {
  const connOpts = context?.conn_opts as IBambooHRConnectionOptions | undefined;
  const opts = context?.opts as Record<string, unknown> | undefined;
  const employeeId = opts?.employee_id as string | undefined;

  if (!connOpts?.token || !connOpts?.company_domain || !employeeId) {
    return [];
  }

  const categories = await getEmployeeFileCategories(connOpts, employeeId);

  return categories.map((category) => ({
    value: String(category.id),
    display_name: category.name,
  }));
};

/**
 * Get company file categories as allowed values for action options.
 */
export const getCompanyFileCategoriesAllowedValues = async (
  context: Record<string, unknown>
): Promise<IQoreAllowedValue<string>[]> => {
  const connOpts = context?.conn_opts as IBambooHRConnectionOptions | undefined;

  if (!connOpts?.token || !connOpts?.company_domain) {
    return [];
  }

  const categories = await getCompanyFileCategories(connOpts);

  return categories.map((category) => ({
    value: String(category.id),
    display_name: category.name,
  }));
};
