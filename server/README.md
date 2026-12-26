# Push server

Sends the app's notifications. It listens at relays for notes that name someone who turned notifications on, and passes them to the push service of their browser. One small Node process with a SQLite file, and an admin page.

## Deploy to exe.dev

Needs an [exe.dev](https://exe.dev) account with a plan, and its SSH key on this computer.

```
./deploy.sh yeti-push          # name of the VM, must be free on exe.dev
```

The first run creates the VM and opens its web address to everyone; notifications are asked for by phones that are not signed in there. Run it again to deploy changes. It bundles the server into one JavaScript file first (`npm run build`), which takes about 40% less memory than running the `.ts` files. `setup.sh` is the part that runs on the VM: Node, a user of its own, and the systemd service `yeti-push`, which starts again after a crash or a restart.

Without a computer: `https://exe.dev/shell` takes the same commands as `ssh exe.dev`, for example `share set-public yeti-push`.

The admin page is `https://<vm>.exe.xyz/`. Its first password: `ssh <vm>.exe.xyz sudo cat /etc/yeti-push.env`. Change it in the page. If you forget it, change that file and `sudo systemctl restart yeti-push`: a new one there takes over again.

The log: `ssh <vm>.exe.xyz journalctl -u yeti-push`.

The app uses `https://yeti-push.exe.xyz` (`PUSH_SERVER` in `src/config.ts`). Build with `VITE_PUSH_SERVER` for another address, or empty to leave notifications out.

Keep it at one server: two would each send everything. `/var/lib/yeti-push` holds the key that all subscriptions belong to. If it is lost, people are registered again the next time they open the app.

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
