import { loadVapidKeys } from '../reminders/vapid.js';
import { publicKeyOf } from '../reminders/webPush.js';

export const pushPublicKey = async (c, { auth, db }) => {
  const authorization = c.req.header('authorization');
  if (!authorization) return c.json({ error: 'Missing authorization' }, 401);

  const user = await auth.getUser(authorization.replace('Bearer ', ''));
  if (!user) return c.json({ error: 'Unauthorized' }, 401);

  return c.json({ publicKey: publicKeyOf(await loadVapidKeys(db)) });
};
