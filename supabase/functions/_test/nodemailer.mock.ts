// Test double for npm:nodemailer@6; tests set globalThis.__sendMail
export default {
  createTransport: () => ({ sendMail: (m: unknown) => (globalThis as any).__sendMail(m) }),
};
