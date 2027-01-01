import nodemailer from 'nodemailer';

// A dead mail server must not keep the request open for minutes
const TIMEOUTS = { connectionTimeout: 10_000, greetingTimeout: 10_000, socketTimeout: 20_000, dnsTimeout: 10_000 };

export const sendMail = ({ host, port, user, pass, from, senderName }, message) => nodemailer.createTransport({
  host,
  port,
  secure: port === 465,
  // Local mail catchers such as Mailpit accept unauthenticated mail
  ...(user ? { auth: { user, pass } } : {}),
  ...TIMEOUTS,
}).sendMail({ from: `${senderName || 'Projekt-Planer'} <${from}>`, ...message });
