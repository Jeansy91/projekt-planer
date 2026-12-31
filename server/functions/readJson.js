// The message of the parser quotes the body, which can hold a password
export const readJson = (c) => c.req.json().catch(() => {
  throw new Error('Invalid JSON body');
});
