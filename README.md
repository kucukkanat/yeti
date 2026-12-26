# Yeti

A nostr client that feels like a native phone app: short notes from the people you follow, newest first. It is a static web app that can be added to the Home Screen. Its only server of our own is optional and sends notifications (`server/`).

## Run

Needs Node 22.18 or newer.

```
npm install
npm run relay        # two local relays with sample people
npm run dev:mock     # http://localhost:5173/?as=sam, talking only to those relays
```

`npm run dev` uses real public relays. Whatever you do there is public, including the Start button.

## Test

| Command | What it does |
| --- | --- |
| `npm run check` | Types, lint, unit tests, production build with a size limit |
| `npm test` | Unit tests only. No browser needed |
| `npm run e2e` | Builds with sample data and drives it in Chromium. Needs Playwright installed globally and ports 4173, 7777 and 7778 free |

All tests run against the mock relay in `tests/mock-relay`. They never publish anything to public relays.

## Structure

```
src/app        shell, navigation, keyboard shortcuts
src/features   screens: feed, account, messages, discover, library, media
src/ui         components, looks, motion
src/nostr      relays, storage, accounts, signing, private messages
src/lib        small helpers
tests          unit, e2e, mock relay
server         push notifications, with an admin page
mascot         the yeti: model, rig, animation, baking
```

`ARCHITECTURE.md` says how the code works and which interfaces to use.

## Build and hosting

`npm run build` writes `dist/`, a static site for the folder `/yeti/`. Set `VITE_BASE` for another folder. Relays and media servers come from `src/config.ts` and can be set with `VITE_RELAYS`, `VITE_INDEXERS`, `VITE_SEARCH_RELAYS` and `VITE_MEDIA_SERVERS`.

## Deployment

Every push to `main` runs the unit tests, builds, and publishes `dist/` to GitHub Pages (`.github/workflows/pages.yml`).

## Not here yet

- Notifications for private messages, and for new followers.
- Zaps.
- Comments on articles. They can be read, liked, reposted, saved and shared.
- Private entries in the saved list. Those written by other apps are kept but not shown.
- Translation works where the browser has a translator of its own (Chrome on a computer). The menu item is missing elsewhere.

The yeti's model, rig and animations are in `mascot/`.
