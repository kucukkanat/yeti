# Push server

Sends the app's notifications. It listens at relays for notes that name someone who turned notifications on, and passes them to the push service of their browser. One small Node process with a SQLite file, and an admin page.

## Deploy to Fly.io

Needs [flyctl](https://fly.io/docs/flyctl/install/), signed in, and an organisation with billing set up.

```
./deploy.sh yeti-push          # app name, must be free on Fly.io; second argument: organisation
```

The first run creates the app and a volume, and prints the admin password once. Run it again to deploy changes. The admin page is `https://<app>.fly.dev/`. Change the password there. If you forget it, `fly secrets set ADMIN_PASSWORD=<a new one> -a <app>` takes over again.

The app uses `https://yeti-push.fly.dev` (`PUSH_SERVER` in `src/config.ts`). Build with `VITE_PUSH_SERVER` for another address, or empty to leave notifications out.

Keep it at one machine: two would each send everything. The volume holds the key that all subscriptions belong to. If it is lost, people are registered again the next time they open the app.

## Admin page

People and devices (test, remove), relay connections, recent results, who can register, limits, pause, announcements to every device, and the password.

## Run locally

```
npm install
ADMIN_PASSWORD=at-least-12-characters npm start     # http://localhost:8080
```

`ALLOW_LOCAL=1` accepts `ws://localhost` relays and any push address; never set it on a public server. Start the app with `VITE_PUSH_SERVER=http://localhost:8080`. Tests: `npm test -- push-server` in the main folder.

## What it does and does not do

- Replies, mentions, quotes, likes and reposts.
- Private messages, if someone turns that on: only that one came. Who wrote and what is encrypted, so strangers and muted people cause alerts too. The app tells the server which envelopes are the person's own copies of what they sent; copies from other apps, or from a device without this switch, still alert. Relays that show private messages only to their owner cannot be used; the admin page and the app say so.
- Registering is signed by the account (NIP-98).
- The public part of a mute list is respected. The private part cannot be read by a server.
- It stores public keys, push addresses, choices, relays, and a log of the last seven days without any text.
