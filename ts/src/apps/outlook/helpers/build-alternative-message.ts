import { TQoreFile } from '@qoretechnologies/ts-toolkit';
import MailComposer from 'nodemailer/lib/mail-composer';
import { IOutlookRecipient } from './get-recepient-allowed-values';

const mailbox = ({ address, name = '' }: IOutlookRecipient) => {
  if (!address || /[\r\n]/.test(address)) {
    throw new Error('Each Outlook MIME recipient needs an email address');
  }
  return { address, name };
};

export const buildOutlookAlternativeMessage = async (message: {
  subject: string;
  text: string;
  html: string;
  to: IOutlookRecipient[];
  cc: IOutlookRecipient[];
  bcc: IOutlookRecipient[];
  attachments: TQoreFile[];
}): Promise<string> => {
  const mail = new MailComposer({
    subject: message.subject,
    text: message.text,
    html: message.html,
    to: message.to.map(mailbox),
    cc: message.cc.map(mailbox),
    bcc: message.bcc.map(mailbox),
    attachments: message.attachments.map(({ name, mime_type, content }) => {
      const base64 = typeof content === 'string' ? content.replace(/\s/g, '') : undefined;
      const bytes = Buffer.from(base64 ?? '', 'base64');
      if (base64 !== bytes.toString('base64')) {
        throw new Error('Outlook MIME attachments require base64 file content');
      }
      return { filename: name, contentType: mime_type, content: bytes };
    }),
    disableFileAccess: true,
    disableUrlAccess: true,
  }).compile();
  // Graph receives the recipients in the MIME headers, without a separate SMTP envelope.
  mail.keepBcc = true;
  return (await mail.build()).toString('base64');
};
