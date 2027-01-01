import { loadVapidKeys } from '../reminders/vapid.js';
import { publicKeyOf } from '../reminders/webPush.js';

export const pushPublicKey = async (c, { db }) => c.json({ publicKey: publicKeyOf(await loadVapidKeys(db)) });
