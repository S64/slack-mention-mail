import type { Config } from "./config";
import type { Notification } from "./domain";
import { renderTemplate } from "./template";

export interface RenderedEmail {
  subject: string;
  text: string;
}

export function renderEmail(notification: Notification, config: Config): RenderedEmail {
  const subject = renderTemplate(config.emailSubjectTemplate, notification).replace(/\r\n|\r|\n/g, " ");
  const text = renderTemplate(config.emailBodyTemplate, notification);

  return { subject, text };
}

export async function sendEmail(config: Config, notification: Notification) {
  const rendered = renderEmail(notification, config);

  return config.email.send({
    from: config.emailFrom,
    to: [...config.emailTo],
    subject: rendered.subject,
    text: rendered.text,
  });
}
