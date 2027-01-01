import { EQoreAppActionCode, QoreAppCreator, TQoreOptions } from '@qoretechnologies/ts-toolkit';
import { getQoreContextRequiredValues, humanizeNameTitle } from '../../../global/helpers';
import { BIG_ML_APP_NAME, BigMlError } from '../constants';
import { bigMlApiClient } from '../helpers/constants';
import { getBigMlAnomalyDetectorAllowedValues } from '../helpers/get-anomaly-detector-allowed-values';
import { getBigMlProjectAllowedValues } from '../helpers/get-project-id-allowed-values';
import { getBigMlDatasetAllowedValues } from '../helpers/get-dataset-allowed-values';
import { typedId } from '../helpers/typed-id';

const action = 'create_batch_anomaly_score';

const options = {
  anomaly: {
    type: 'string',
    required: true,
    allowed_values_creatable: true,
    get_allowed_values: getBigMlAnomalyDetectorAllowedValues,
  },
  dataset: {
    type: 'string',
    required: true,
    allowed_values_creatable: true,
    get_allowed_values: getBigMlDatasetAllowedValues,
  },
  name: {
    type: 'string',
    preselected: true,
  },
  description: {
    type: 'string',
    required: false,
  },
  tags: {
    type: {
      type: 'list',
      element_type: 'string',
    },
    required: false,
  },
  project: {
    type: 'string',
    required: false,
    get_allowed_values: getBigMlProjectAllowedValues,
  },
} satisfies TQoreOptions;

const createBatchAnomalyScore = QoreAppCreator.createLocalizedAction<typeof options>({
  app: BIG_ML_APP_NAME,
  action,
  action_code: EQoreAppActionCode.ACTION,
  options,
  api_function: async (obj, _opts, context) => {
    const { token, username, anomaly, dataset } = getQoreContextRequiredValues({
      context: { ...context, opts: obj },
      connectionFields: ['token', 'username'],
      optionFields: ['anomaly', 'dataset'],
      ErrorClass: BigMlError,
    });

    const { description, project, name, tags } = obj || {};

    try {
      const checkedAnomaly = typedId(anomaly, 'anomaly');
      const checkedDataset = typedId(dataset, 'dataset');
      const response = await bigMlApiClient({
        token,
        username,
        method: 'POST',
        path: `batchanomalyscore`,
        body: {
          anomaly: checkedAnomaly,
          dataset: checkedDataset,
          ...(name && { name }),
          ...(description && { description }),
          ...(project && { project }),
          ...(tags && { tags }),
        },
      });

      return response;
    } catch (error) {
      throw new BigMlError(`Failed to ${humanizeNameTitle(action)}: ${error}`);
    }
  },
  response_type: {
    type: 'hash',
    fields: {
      all_fields: { type: 'bool' },
      anomaly: { type: 'string' },
      anomaly_status: { type: 'bool' },
      anomaly_type: { type: 'integer' },
      category: { type: 'integer' },
      code: { type: 'integer' },
      configuration: { type: 'string' },
      configuration_status: { type: 'bool' },
      created: { type: 'string' },
      creator: { type: 'string' },
      dataset: { type: 'string' },
      dataset_status: { type: 'bool' },
      description: { type: 'string' },
      excluded_fields: {
        type: {
          type: 'list',
          element_type: 'string',
        },
      },
      fields_map: { type: 'hash' },
      header: { type: 'bool' },
      importance: { type: 'bool' },
      input_fields: {
        type: {
          type: 'list',
          element_type: 'string',
        },
      },
      locale: { type: 'string' },
      name: { type: 'string' },
      name_options: { type: 'string' },
      newline: { type: 'string' },
      output_dataset: { type: 'bool' },
      output_dataset_resource: { type: 'string' },
      output_dataset_status: { type: 'bool' },
      output_fields: {
        type: {
          type: 'list',
          element_type: 'string',
        },
      },
      private: { type: 'bool' },
      project: { type: 'string' },
      resource: { type: 'string' },
      rows: { type: 'integer' },
      score_name: { type: 'string' },
      separator: { type: 'string' },
      shared: { type: 'bool' },
      size: { type: 'integer' },
      source: { type: 'string' },
      source_status: { type: 'bool' },
      status: {
        type: {
          type: 'hash',
          fields: {
            code: { type: 'integer' },
            message: { type: 'string' },
            progress: { type: 'number' },
          },
        },
      },
      subscription: { type: 'bool' },
      tags: {
        type: {
          type: 'list',
          element_type: 'string',
        },
      },
      type: { type: 'integer' },
      updated: { type: 'string' },
    },
  },
});

export default createBatchAnomalyScore;
