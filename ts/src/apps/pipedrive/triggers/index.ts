import { withWebhookFind } from '../../../global/helpers/webhook-find';
import activityTrigger from './activity.trigger';
import { findPipedriveWebhook } from './constants';
import dealTrigger from './deal.trigger';
import leadTrigger from './lead.trigger';
import noteTrigger from './note.trigger';
import organizationTrigger from './organization.trigger';
import personTrigger from './person.trigger';
import userTrigger from './user.trigger';

export const PipedriveActivityTrigger = withWebhookFind(activityTrigger, findPipedriveWebhook);
export const PipedriveDealTrigger = withWebhookFind(dealTrigger, findPipedriveWebhook);
export const PipedriveLeadTrigger = withWebhookFind(leadTrigger, findPipedriveWebhook);
export const PipedriveNoteTrigger = withWebhookFind(noteTrigger, findPipedriveWebhook);
export const PipedriveOrganizationTrigger = withWebhookFind(
  organizationTrigger,
  findPipedriveWebhook
);
export const PipedrivePersonTrigger = withWebhookFind(personTrigger, findPipedriveWebhook);
export const PipedriveUserTrigger = withWebhookFind(userTrigger, findPipedriveWebhook);
