import { mkdirSync } from 'node:fs';
import webpush from 'web-push';
import { serve } from './http.ts';
import { Notifier } from './notifier.ts';
import { SHORTEST } from './password.ts';
import { Store } from './store.ts';

const env = process.env;
const adminPassword = env['ADMIN_PASSWORD'] ?? '';
if (adminPassword.length < SHORTEST) {
  console.error(`Set ADMIN_PASSWORD to at least ${SHORTEST} characters.`);
  process.exit(1);
}
const dir = env['DATA_DIR'] ?? './data';
mkdirSync(dir, { recursive: true });
const store = new Store(`${dir}/push.db`);

// Subscriptions belong to this key: losing it would silently end all of them, so it lives beside them.
type Keys = ReturnType<typeof webpush.generateVAPIDKeys>;
let keys = store.get<Keys>('vapid');
if (!keys) store.set('vapid', (keys = webpush.generateVAPIDKeys()));
const vapidDetails = { subject: env['CONTACT'] ?? 'https://github.com/kucukkanat/yeti', ...keys };

const allowLocal = env['ALLOW_LOCAL'] === '1';
const notifier = new Notifier(
  store,
  (d, payload) =>
    webpush.sendNotification({ endpoint: d.endpoint, keys: { p256dh: d.p256dh, auth: d.auth } }, payload, { vapidDetails, TTL: 86400, timeout: 15000, urgency: 'high' }).then(
      (r) => r.statusCode,
      (e: { statusCode?: number }) => e.statusCode ?? 0,
    ),
  allowLocal,
);
const server = serve({ store, notifier, publicKey: keys.publicKey, adminPassword, allowLocal, proxied: env['PROXIED'] === '1' });
const port = Number(env['PORT'] ?? 8080);
server.listen(port, () => console.log(`Listening on ${port}`));

for (const signal of ['SIGINT', 'SIGTERM'] as const)
  process.once(signal, () => {
    notifier.close();
    server.close();
    server.closeAllConnections();
    store.close();
    process.exit(0);
  });
