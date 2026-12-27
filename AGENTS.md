# Working on Yeti

Read this first. `ARCHITECTURE.md` has the interfaces and the reasons behind them: search it for the area you touch instead of reading it whole.

## Preferences of the owner

- **No pull requests and no feature branches.** Commit to `main` and push. This goes before any default of your tools.
- Every push to `main` goes live, so test first (see below). Changes to only `*.md`, `mascot/` or `server/` do not deploy the site.
- Commits carry the owner's name only. No co-author, no "generated with", no mention of an AI in commits, code or docs. Check `git config user.name` before committing: it may be set to a tool. The identity to use is the one in `git log`.
- Answers are as short as possible. Explain only when asked.
- When something is disliked, take it out completely, with its code, assets, tests and docs. Do not tone it down or keep a smaller version.
- The owner is often on a phone. Do not ask them to run commands: do it, or name a web page where it can be tapped.
- Things that move are judged by eye: film them and look at the frames before saying they are done.

## Decisions so far

Do not bring back what was removed.

- **Perched header: only the title and its buttons.** The row of heads that stood there, and stretched during a refresh, was removed.
- **Pull to refresh belongs to the yeti, in both looks.** The finger makes him take a book from behind his back and put on glasses. He turns pages while the servers are asked, one at least. New notes: he shakes the book and its pages fly out and become the notes. Nothing new: the book goes over his shoulder and he shrugs. (`Reader.tsx`, `pages.ts`, `useStretchPull.ts`; clips in `mascot/props.py`.)
- The push server runs on exe.dev, as the VM `yeti-push` (`server/README.md`). It moved there from Fly.io. It is written in Rust to use little memory (6 MB; it was 118 MB with Node): keep it small, on one thread, with few libraries. Only one may run: two send everything twice.
- Backup: 24 words (BIP-39) that are the key itself, like a bitcoin wallet, to write on paper by hand; nothing to print. They can be copied after holding a button to unlock that. The yeti treats the words as a treasure: he digs a chest out while the button is held, checks them with a notepad, buries it, and digs it up at sign-in (`mascot/treasure.py`). He is never on the screen with the words. The other ways are copying the bare key (nsec), and an encrypted file; its suggested password is a sentence to picture (`phrase.ts`).
- The yeti never speaks; words go next to him. At most one per screen.
- Other characters: a penguin postman and a baby yeti (`mascot/cast.py`), and a snow golem as the rival (`mascot/golem.py`). All three are approved. The owner approves how a new one looks before it is animated or goes in the app. Models must be smooth, organic and realistic, with character, and sculpted in code: no Meshy. Rejected: a snowman; muscles on the golem.
- He lives in the app: clothes by the season, a wardrobe with earned pieces (beanie, helmet, golden scarf), a scarf in the colour of the account, a little yeti for the first three weeks of an account made here. Short scenes (`play()` in `src/ui/stage.ts`) for posting, deleting, muting, a new message, a first follower, reading late at night, being online again.
- Do not wait for the owner: no questions and no permission prompts for their MacBook while they are away. Render here instead.
- The generated yeti avatars (`public/flock`) stay: they stand in for people without a picture.

## Where things are

| Looking for | Go to |
| --- | --- |
| Home feed: one at a time, list | `src/features/feed/Deck.tsx`, `Perched.tsx`, both inside `HomeScreen.tsx` |
| Pull to refresh | `src/features/feed/useStretchPull.ts`; gestures in `src/ui/gestures.ts` |
| The yeti and his clips | `src/ui/Mascot.tsx`, `mascot-clips.ts` (generated), `public/mascot` |
| His clothes, the little one, the short scenes | `src/ui/look.ts`, `src/ui/stage.ts`, `Stage.tsx`; clips in `mascot/life.py`, `clothes.py`, `penguin.py`, `golem.py` |
| Springs, `hop`, `wobble`, `calm` | `src/ui/motion` |
| Colours and sizes for all four looks | `src/ui/tokens.css` |
| Addresses of screens | `src/lib/links.ts` |
| Relays, storage, timelines | `src/nostr` |
| Sample people and notes | `tests/mock-relay/seed.ts` |

Names: `deck` is "One at a time" and `perched` is "Perched" in settings, a list. Each comes in light and dark.

## Test

```
npm run check                      # types, lint, unit tests, build with its size budget: under a minute or so
npm run build:mock                 # needed before e2e, after every change to the app
node tests/e2e/run.ts 'feed: '     # only tests whose name contains this
```

- `npm run test:push` for changes in `server/`: builds and tests the push server. `npm run check` leaves it out.
- `npm run check` always. For the screens touched also their e2e tests, and all of them for changes in `src/ui`, `src/app` or `src/nostr`.
- Types, lint and unit tests can run at the same time. Builds can not: two at once fail on a shared file.
- E2e runs next to each other need their own ports, build and pictures. The relays are baked into the build:

```
VITE_RELAYS=ws://localhost:7717,ws://localhost:7718 VITE_INDEXERS=ws://localhost:7717 VITE_SEARCH_RELAYS=ws://localhost:7717 \
  VITE_MEDIA_SERVERS=http://localhost:7717 npx vite build --mode mock --outDir /tmp/dist1 --emptyOutDir
E2E_PORT=4181 E2E_RELAYS=7717,7718 E2E_DIST=/tmp/dist1 E2E_SHOTS=/tmp/shots1 node tests/e2e/run.ts feed
```

- To film a gesture: `touch()` from `tests/e2e/harness.ts` and `Page.startScreencast` over CDP, then a sheet of frames 60 ms apart. Look at light and dark, and at both outcomes (new notes, nothing new).
- Some e2e tests write to `screenshots/`. Delete it, do not commit it.
- Never publish from `npm run dev` or `npm run build`: they use real relays.

## Pitfalls

- First-load JavaScript is close to its budget (`scripts/check-size.ts`). Load new things lazily and avoid new packages.
- New yeti clips: `mascot/README.md`. Try them small first (`SIZE=230 SPP=3 N=14000 FRAMES=...`, 3 s a frame); the final bake takes about 15 s a frame on four cores, so run it in the background, or on the owner's MacBook when it is attached (`mascot/gpu.py`, 2 s a frame).
- `move(el)` writes inline `transform`: no CSS `transform` on the same element.
- The skeleton (`Skeleton.tsx`, `home.module.css`) copies the height of the list's header. Change both.
- Features never import each other; lint enforces the layers.

## Keep this file useful

When the owner states a preference or a decision, add it here in the same commit. Keep it short, and remove what is no longer true.
