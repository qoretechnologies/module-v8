import { IQoreAllowedValue, TQoreGetAllowedValuesFunction } from '@qoretechnologies/ts-toolkit';
import { getQoreContextRequiredValues } from '../../../global/helpers';
import { ModelInfo } from '@anthropic-ai/sdk/resources/models';
import { CLAUDE_CONN_OPTIONS } from '../constants';
import { listClaudeModels } from './list-models';

const mapClaudeItemToAllowedValue = (item: ModelInfo): IQoreAllowedValue<string> => {
  return {
    value: item.id,
    display_name: item.display_name,
  };
};

export const getClaudeModelAllowedValues: TQoreGetAllowedValuesFunction<
  typeof CLAUDE_CONN_OPTIONS,
  string
> = async (context) => {
  const { token } = getQoreContextRequiredValues({
    context,
    connectionFields: ['token'],
  });

  return (await listClaudeModels(token)).map(mapClaudeItemToAllowedValue);
};
