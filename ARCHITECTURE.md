# Architecture

Read AGENTS.md first for how we work. This file says how the code is laid out, which APIs to use and who edits what.

## Run it

```
npm install
npm run relay            # two local relays with sample people: ws://localhost:7777 and :7778
npm run dev:mock         # app on http://localhost:5173, talking only to those relays
```

Open `http://localhost:5173/?as=sam` to be signed in as Sam. Other ids: mara, tobi, june, rafa, ines, otto, noor, pim, lena. `?as=` exists only in mock mode. Without it you get the welcome screen.

`npm run relay -- --live` posts two notes after 15 s and one per minute (for the "2 new" pill). `--latency 300` slows everything down. `--log` prints traffic. The relays keep events in memory; restart to reset. Your browser keeps its own cache, so clear site data for a truly fresh start.

| Command | What it does |
| --- | --- |
| `npm run typecheck` / `lint` / `test` | Must be clean before you hand over |
| `npm test -- timeline` | One test file |
| `npm run build` | Production build. Fails if first-load JS is over the budget in `scripts/check-size.ts` |
| `npm run e2e` | Builds mock mode into `dist-mock`, runs every `tests/e2e/*.e2e.ts` in Chromium at 390x844, screenshots in `tests/e2e/shots` |
| `node tests/e2e/run.ts sheet` | Only tests whose name contains "sheet", using the last mock build |
| `npm run check` | typecheck, lint, test, build |

The e2e run needs ports 7777, 7778 and 4173, so stop `npm run relay` first and do not run two at once. To run beside someone else, build with your own `VITE_RELAYS`, `VITE_INDEXERS`, `VITE_MEDIA_SERVERS` and `--outDir`, and set `E2E_PORT`, `E2E_RELAYS`, `E2E_DIST` and `E2E_SHOTS`.
`npm run dev` and `npm run build` use the REAL default relays. Reading from them by hand is fine. Never publish from there: that includes the Start button, which announces the new account.

## Who edits what

| Area | Owner |
| --- | --- |
| `src/features/feed/`, `src/ui/note/` | feed: Home in both modes, thread, composer, Activity |
| `src/features/account/`, `src/nostr/signers/` | account: welcome, first steps, sign in, You, profiles (`/p/:id`), edit profile, backup, settings, connections, remote signer |
| `src/features/messages/` | messages: Messages, chat, new chat, their background service |
| `src/features/discover/` | discover: Discover, search, topic, pack |
| `src/features/library/` | library: saved, lists of people and their feeds, articles |
| everything else | shared: `src/app`, `src/nostr`, `src/ui`, `src/lib`, config files, `tests/mock-relay` |

Rules that keep four people out of each other's way:

- Work inside your folder. Add screens, components, hooks, CSS modules and tests there. Tests may sit next to the code (`src/features/x/y.test.ts`) or be `tests/unit/x-*.test.ts`; e2e tests go in your own `tests/e2e/<feature>.e2e.ts`.
- Features never import each other (lint enforces it). Link by address with `links`.
- Shared files: only small additions or bug fixes, never renames or rewrites. Do not reformat. If you add something to `src/ui/index.ts` or `src/nostr/index.ts`, append one line. If a shared API has to change shape, say so in your hand-over instead of changing it.
- Every address in `src/lib/links.ts` already has a route. A new screen that only your feature opens does not need an entry there; put the path in your own `index.ts`.
- New npm packages touch `package.json` for everyone. Avoid them; lazy-load what you cannot avoid.

Every screen under `src/features` marked `STUB` is a placeholder to replace. Several use real data and show how the hooks fit together.

## Layers

```
src/features/*  ->  src/app (index.ts only)  ->  src/ui  ->  src/nostr  ->  src/lib
```

`src/ui`, `src/nostr` and `src/lib` never import from app or features (lint enforces it). Import with the `@/` alias: `@/ui`, `@/nostr`, `@/app`, `@/lib/time`. Inside your own `index.ts` import from `@/app/feature`, not `@/app`.

## Screens and routes

A feature's `index.ts` is its whole registration:

```ts
export default defineFeature({
  id: 'discover',
  tabs: { find: lazyScreen(() => import('./DiscoverScreen')) },       // home | find | chats | bell | me
  routes: [
    { path: '/t/:tag', screen: lazyScreen(() => import('./TopicScreen')), tab: 'find', label: 'Topic' },
    // presentation: 'push' (default) | 'sheet'; size: 'full' (default) | 'auto', for sheets
  ],
  services: [{ load: () => import('./service') }],                    // optional background work
});
```

- `tab` is what sits underneath when the address is opened from outside the app. `label` is the accessible name of the screen.
- Fixed segments win over parameters: `/messages/new` beats `/messages/:id`.
- A lazy screen is its own chunk, fetched in the background shortly after start.
- A service module exports `start({ client, pubkey }) => stop`. It runs while that account is signed in. Set tab badges there with `setBadge('chats', 3)`; 0 clears.

```tsx
const { params, query } = useRoute<{ tag: string }>();     // from @/app
nav.push(links.profile(pubkey));                           // tab paths switch tab; double taps are ignored
nav.replace(path);                                         // swap the top screen, no animation
nav.back();
nav.popToRoot(() => ...);                                  // close everything above the tabs, then continue
nav.switchTab('find');
nav.present(<ActionSheet title="Note" actions={[...]} />, 'Note options');   // any element as a sheet
pathForEntity('nostr:nevent1...');                         // path or null, for pasted ids
```

`nav` works outside React. Every history entry stores the whole stack, so back, forward, reload and deep links restore the same screens. Sheets shown with `present` are closed by back and forgotten on reload. After signing in, use `popToRoot`, not `replace('/')`, so back does not return to the form.

`links`: home, discover, messages, activity, you, welcome, signIn, editProfile, backup, settings, connections, newChat (strings), and note(event), compose({ reply, quote, text }), profile(pubkey), chat(pubkey), topic(tag), pack(pubkey, identifier), search(q) (functions). Ids in addresses are NIP-19; decode with `parseEntity(params.id)`.

## UI (`@/ui`)

**Screen** is the frame for every screen. It reads how it is presented from context: large title in a tab, bar with back button when pushed, grab handle with Cancel in a sheet.

```tsx
<Screen title="Replies" action={<Button>Post</Button>} footer={<InputBar ... />}>...</Screen>
```

Props: `titleNode`, `action`, `footer` (pinned above the keyboard), `header={false}`, `scroll={false}` (bring your own scroller), `background`, `statusBar` (any CSS colour, `var()` allowed), `bodyRef`, `dismiss` (sheet button text). Its own scroller goes to the top when the active tab is tapped; with `scroll={false}` call `useTabReselect(() => scrollToTop(ref.current))`. `useScreen()` gives `{ active, presentation, close }`. Put `data-autofocus` on the element that should get focus when the screen opens.

| Component | Notes |
| --- | --- |
| `Button` look primary, soft, plain, danger; `wide` | Pill. Touch area is at least 44px |
| `IconButton icon label`, `Icon name`, `Pressable` | Icon paths are in `src/ui/icons.ts` |
| `Link to stop` | Real anchor for in-app paths. `stop` when it sits inside something tappable |
| `TextField`, `TextArea`, `InputBar`, `Switch` | Fields take label, hint, error |
| `Heading`, `Group`, `Row`, `Dot`, `Footnote` | Lists: cards in one mode, ruled rows in the other. `Row` takes start, title, sub, end, to or onClick, clip, danger |
| `EmptyState`, `Spinner`, `Mascot pose` | Poses: idle, wave, search, sleep, shrug, carry, happy, startled; found and toss after a pull; chest, bury, quiz, right, wrong, dig, treasure around a backup; steps (the little one), cable (offline), paint (uploading), nomail (penguin), grump (golem). The rest belong to scenes, see `play` |
| `Avatar pubkey size`, `Name pubkey` | Loads the profile itself |
| `RichText content inherit interactive chips` | Give it `parseContent(event)`. Quotes are not drawn by it; `NoteRow` draws them |
| `Sensitive id content`, `useCovered` | Wrap text and media of a note in it: covers notes with a content warning until someone chooses to look |
| `MediaGrid media onOpen fill` | Reserves space, blurhash, up to five items |
| `NoteRow note repostedBy actions`, `NoteActions note onReply more` | Any list of notes. Rows carry the menu (quote, share, mute, delete) and open a reply on the note's own screen |
| `Quotes`, `QuoteCard`, `FoldedText`, `like()`, `repost()`, `celebrate()` | Pieces of a note, with the same motion everywhere |
| `usePresent()` | `nav.present` for components in `src/ui` |
| `toast(text, { action })`, `toastError(e)` | Errors from `@/nostr` are written to be shown as they are |
| `usePullToRefresh(scroller, content, indicator, onRefresh)` | Moves elements directly |
| `attachDrag`, `attachPull`, `Velocity` | Build new gestures from these |

**Looks.** `<html data-mode="deck|perched" data-theme="light|dark">`. Style only with the variables in `src/ui/tokens.css` and all four combinations work. Where layouts really differ, use `:global([data-mode='deck']) .x` in a CSS module or `useFeedMode()`. Choices are saved with `setPref('feedMode' | 'theme', value)`; read them with `usePrefs()`. `<div {...authorTint(pubkey)}>` sets `var(--tint)` to that person's colour in the current theme. `tests/unit/contrast.test.ts` holds every token pair and author colour to 4.5:1; add your pair there if you add a token.

**Motion.** `src/ui/Stack.tsx` and `slide.ts` own screen transitions: 420 ms, `cubic-bezier(.32,.72,0,1)`, 28% parallax, as in the prototypes. A drag from anywhere to the right goes back. Things that need sideways dragging themselves: scrollers are detected when they are not at their start (also give them `touch-action: pan-x pan-y`); mark other areas with `data-noswipe`. Animate only transform and opacity, and do not set state from pointer moves.

**Motion kit** (`src/ui/motion`, exported from `@/ui`). One spring loop drives everything; use it instead of durations and curves of your own.

- Every button and link already squashes on touch. Add `data-press` to other tappable elements, `data-nopress` to opt out.
- `move(el).set({ y: 40 }).to({ y: 0 }, { spring: 'bouncy', velocity: { y: -300 }, delay: 40 })`. Properties: x, y, scale, scaleX, scaleY, rotate, opacity. Calling `to` again redirects mid-flight. It resolves true on arrival, false when replaced. Springs: snappy, bouncy, gentle, heavy. It writes inline `transform`, so do not combine it with a `transform` in CSS on the same element.
- `flip(el, fromRect)` plays an element from another rectangle to where it is now, for shared elements and list changes.
- `hop(el)`, `wobble(el)`, `burst(x, y, colors)`, `haptic('tick' | 'success')`, `<Count value={n} />`.
- `calm()` is true for reduced motion and for the Calm motion setting. The kit already respects it.
- `haptic()` is also where interface sounds come from (`motion/sound.ts`, synthesised, loaded only when the Sounds setting is on; it is off by default). Do not play anything elsewhere.

**Shared elements** (`src/ui/hero.ts`). When a screen slides over another, the avatar, the name, the time and the words they share travel between both places, word by word. The slide moves them, so they follow the finger on the way back and can be caught. A screen opts in by saying what it is about: `data-hero="note"` on the element that has `data-note`, or `data-hero="person"` around an `Avatar`. The other side needs nothing but the usual `data-note` and `data-part="name|when|text"`; every `Avatar` carries `data-who`. Texts over 48 words, or with a word broken over two lines, stay where they are.

**The yeti** (`src/ui/Mascot.tsx`). A pose plays once and flows into standing still; sleeping goes on, and he nods off again after a poke. `react={{ pose, n }}` plays a pose when `n` changes, for moments while he is already there. `held` scrubs his clip with a value from 0 to 1, such as how full a `HoldButton` is (`progress`). Clips are fetched when he first comes into view and decoded off the main thread; only two stay in memory (about 30 MB each). At most one per screen, and never where someone is reading. In both looks of the feed he waits above the first note and comes in with a pull (`features/feed/Reader.tsx`). `pull` scrubs the clip `book`; let go, it plays on into `read`, which loops until `react` asks for `found` or `toss`, and that starts between two pages. `onCue` is the moment the pages leave the book or he shrugs. Until then `HomeScreen` holds the new notes back, so they can come out of the book (`pages.ts`). If a clip cannot be had they come in anyway after a short wait.

**What he looks like** (`src/ui/look.ts`, all pure). `casting` decides which clip is really played: dressed for the season or from the wardrobe (`prefs.wear`, `/settings/yeti`), or the little yeti for accounts made on this device in their first three weeks (`Account.made`). Clothes and the little one only come where every clip he flows into has them, so nothing changes on him halfway; a clip that is not there falls back to the plain one. `dye` gives the scarf the colour of the account, pixel by pixel after each frame is drawn (about 0.1 million pixels, on a canvas that stays in main memory). Clips with other red things, and the other characters, are in `PLAIN`. What has been earned is worked out in `features/account/earned.ts` and kept per account.

**Scenes** (`src/ui/stage.ts`, `Stage.tsx`). `play({ id, who?, words?, to? })` is a short appearance above the tab bar or on top of a message, from anywhere, also outside React. Nothing waits for it. It is skipped when somebody is already in sight, when motion is calm or when a clip cannot be had; scenes with words are news and come anyway. The code and the clips are fetched first, so two characters start together. plane: a note went out. crash: it did not. eat: a note is deleted. mute: the yeti pushes the golem out of the picture. power: connected again. post: the penguin with a message (`messages/postman.ts` says when). carpet: the first follower ever. night: after twenty minutes of reading between 23:00 and 5:00 (`feed/late.ts`). While pictures upload he paints them: `feed/Painter.tsx` puts the real picture on the canvas in the clip, at `EASEL`.

**Wide screens.** From 1000 px and once signed in, `.app` has `data-beside`: a menu with words (`TabBar rail`), the tab, and pushed screens in a column of their own. It is one tree with other CSS, so resizing keeps everything open. Tabs stay in use beside a pushed screen, and what is opened from them replaces what was open (`nav.beside`). Sheets become dialogs. Style for it with `:global([data-beside])`; `useWide()` is for the shell.

**Keys** (`src/app/shortcuts.ts`): `KEYS` drives both the handler and the "?" sheet. A screen offers actions with `useShortcuts({ next, like, ... }, active)` from `@/app`.

**Keyboard.** `--kb` is the height of the keyboard and `[data-keyboard]` is set on `<html>` while it is open. `Screen` already uses it. iOS only opens the keyboard when focus happens inside the tap itself, so an input on a screen that has just been pushed may need a second tap there.

**Safari.** Give every scroller its own `touch-action`: inside a scroller, what the elements around it allow no longer counts. Copying, sharing and file pickers must start in the tap itself, before any `await`; in an `ActionSheet` mark such actions `now`. A button that should leave the keyboard up needs `preventDefault` on both pointerdown and mousedown. `tests/e2e/iphone.e2e.ts` imitates what Chromium can of this.

## Data (`@/nostr`)

All events in the store are verified. Treat their content as hostile anyway: render through `RichText`, `cleanLine(text, max)` for single-line strings, and `safeUrl(url)` before any href or src.

| Hook | Returns |
| --- | --- |
| `useMe()`, `useAccount()`, `useSession()` | Pubkey or null; account with `kind`, `backedUp`; all accounts |
| `useProfile(pubkey)` | Always printable `name`, plus `named`, `about`, `picture`, `address`, ... Loads in batches |
| `useTimeline(key, { filter, replies, accept, hints } \| null)` | `{ timeline, state }`, see below |
| `useThread(id, hints, author)` | `{ focus, ancestors, replies: [{ event, depth, parentId }], status }`, live |
| `useEvent(id, hints, author)` | One event, fetched when missing |
| `useEvents(filter \| null)` | `{ events, ready }`, a plain live query, newest first |
| `useNoteStats(id)` | `{ replies, reposts, likes, liked, reposted }`, optimistic |
| `useContacts(pubkey?)`, `useIsFollowing(pubkey)`, `useIsMuted(pubkey)` | Optimistic |
| `useListsReady()` | False until own lists are known. Do not say "you follow nobody" before that |
| `useOwnKnown(kind)`, `useListsTrouble()` | Whether it is certain that an own list exists or not; what keeps the lists from loading |
| `useReplaceable(kind, pubkey, d)` | Latest version in memory, does not fetch |
| `useRelayStatuses()`, `useDelivery(eventId)` | idle, connecting, open or waiting by URL; sending, sent or failed |

**Timeline.** `state`: `items` (`{ id, event?, repost?, at }`; use `useEvent(item.id)` when `event` is missing), `newCount`, `newAuthors`, `status`, `loadingMore`, `end`, `offline`. Cached notes come first. Anything newer than the anchor waits in `newCount` until `timeline.showNew()`. Call `timeline.setAnchor(item.at)` with the top visible item as the reader scrolls. `timeline.loadMore()` near the end, `timeline.refresh()` for pull to refresh. Own posts appear at once. Replies are left out unless `replies: true`; muted people always are. The same key gives the same list for a minute after leaving. Unchanged items keep their identity, so memoised rows do not render again.

The feed remembers its place by note id, not by scroll offset (`src/features/feed/place.ts`), which is what survives a mode switch, new notes and deletions. A timeline paints from disk only notes saved on an earlier visit; one that another screen just fetched does not count as a cached feed.

**Actions**, on `client.actions`. They update the UI at once, then sign, store and queue. Attach `.catch(toastError)`.

```ts
post({ content, replyTo, quote, imeta, warning, poll }) // adds reply, mention, quote and topic tags
setLiked(event, on)  setReposted(event, on)  remove([events])
follow([pubkeys])  unfollow([pubkeys])  setMuted(pubkey, on)
updateProfile({ display_name, about, ... }) // merges; '' clears a field
changeRelay(url, { read, write } | null)  changeDmRelay(url, on)  turnOnMessages()  announceNewAccount()
react(event, emoji)                         // in place of a heart
setListed('save' | 'pin', event, on)        // bookmarks and pinned notes, both public
setMutedEntry('word' | 't' | 'e', value, on) // mutedEntries() lists everything
report({ pubkey, note? }, reason, words)    // never sent to the inbox of the person it is about
vote(poll, optionIds)                       // read with readPoll and tally
createSet(title, people)  setInSet(d, pubkey, on)  renameSet(d, title)   // lists of people, kind 30000
editList(kind, (tags) => tags, content?)    // for any other list of the person's own
restoreList(event)                          // an earlier version, from client.own.backups(kind)
publish({ kind, tags, content })            // anything else
send(event, relays?)                        // already signed and not ours to show, such as gift wraps
```

Always change replaceable lists through `editList` or a method built on it, and describe the change instead of sending a whole list a screen happens to show. The change is applied to the current version (`src/nostr/own-lists.ts`):

- The person's write relays are looked up first, then asked together with the defaults and indexers. While a live subscription on all of them is up to date, no question is needed.
- "No such list" counts only when every write relay has really answered. With only a local copy, most of them must have. Otherwise the edit is refused with a message that names who did not answer.
- The version being replaced is kept on the device (last three).
- Tabs take turns (`src/lib/locks.ts`), and each starts from what the last one wrote.
- An action belongs to the account that started it. It stops if another account is in use by the time it could be signed.

Screens that offer such changes wait for `useOwnKnown(kind)`: not loaded is not the same as empty.

**Hiding.** Ask `client.actions.isHidden(note)` (`useIsHidden(note)`), not only `isMuted(pubkey)`: a mute list also holds words, topics and conversations, and a part that only its owner can read (`src/nostr/mutes.ts`). That part is opened once per version, kept in encrypted storage, and never changed from here.

**Addresses.** Anyone can claim any address (NIP-05). Show the one from `useVerifiedAddress(profile, rowRef?)`, never `profile.address`: it stays empty until the website has confirmed it. Lists pass the element, so that only rows in view are checked.

**Signing out** deletes every entry of `client.db` with the person's pubkey in its key. Put it there for anything that belongs to an account.

**Session**, on `client.session`: `createAccount()`, `importSecret(nsec)`, `importBackup(ncryptsec, password)`, `addExternal(signer, data)`, `switchTo(pubkey)`, `signOut()`, `exportBackup(password)`, `exportSecret()`, `markBackedUp()`, `signer()`. NIP-49 takes a second or two; show progress. For a browser extension: `openSigner()` from `@/nostr/signers/nip07`, then `addExternal`.

**Backup.** Two ways. 24 words: the key itself as BIP-39 entropy, so every account has them, also those that were never made from words (`exportWords`, `words.ts`). Other apps derive keys from words instead (NIP-06); signing in reads both, and when 24 words could be two accounts it takes the one the relays know, or asks (`WordsScreen.tsx`). Or an encrypted text (NIP-49) as a file or in the clipboard. A page with a code could be printed for a short while in December 2026: its link has the backup behind the `#`, which browsers send to no server, and `nav.fragment` still hands that to the sign-in screen.

**Signers** implement `Signer` in `src/nostr/signers/types.ts`. local, nip07 and nip46 work. nip46 also exports `connectBunker(link)` and `invite(relays)`; its session key stays in the crypto worker (`crypt.createSessionKey(id)`). `tests/mock-relay/signer.ts` is a remote signer for tests.

**Private messages.** `wrapMessage(signer, { content, tags, created_at }, recipients)` returns the rumor and one wrap per person, sender included. Deliver each with `actions.send(wrap.event)`; it routes to that person's kind 10050 relays. An empty target list means they cannot receive messages: check `client.router.dmInbox(pubkey)` first (`client.needPerson(pubkey)` loads it). `unwrapMessages(signer, wraps)` checks signatures and authorship. Gift wrap timestamps are blurred by up to two days, and they may have waited on the sender's phone for days, so query with a `since` two weeks earlier. Wraps for others travel over connections of their own (`Pool`, `hideSender`), which never sign in as the person. Keep decrypted text only in `sealedStorage` (encrypted, per account, removed on sign out), never in `client.db`.

**Lower level**: `client.fetch(filters, { relays, hints })` resolves when every relay has answered; `client.live(filters, { onready })` returns a close function; `client.store.query(filter)`, `client.store.watch(filters, cb)`; `client.loadCached(filter)` brings events from disk; `client.db.get/set(key)` holds small non-private values.

## How the core works

- **Pool** (`pool.ts`, `relay.ts`): connects on demand, closes after 30 s without use, reconnects with jittered backoff and asks only for what it missed. Signs in to a relay (NIP-42) only when the relay insists. With the person's own key only at relays they chose and those of the app (`client.trusts`), never at addresses from other people's notes. About 12 sockets at most as far as there is a choice: unused ones make way first, and optional questions (counts, relay hints) go without. Relays that were unreachable or closed to us are remembered for a day (`pool.bad`) and chosen last; one that never let us in is tried again after 2, 8, 32 seconds and so on, up to 10 minutes.
- **Routing** (`routing.ts`): reads people's notes from the relays they write to, using as few relays as cover everyone, and a second source where it does not cost a connection for a handful of people. Anyone those choices do not lead to a default relay for is also read from two defaults, because many listed relays are gone or refuse strangers. Mentions go to the read relays of whoever is tagged. No list means the default relays. Relay addresses are untrusted: wss only, no private hosts.
- **Accounts and connections**: after switching accounts, connections that had signed in are replaced. Subscriptions a relay closes are opened again with growing pauses, unless it refused for good.
- **Ingest** (`client.ts`): shape check, filter check, signature check in the crypto worker, then the store.
- **Storage** (`db.ts`): events, publish queue and small values in IndexedDB. Pruned beyond 12,000 rows, with a share for each kind (`SHARES`); own events never are. `client.tidy()` runs every five minutes and also drops the oldest notes nobody is looking at from memory. If storage is blocked the app runs from memory.
- **Keys** (`crypto/`): private keys live in the worker, sealed at rest with a WebCrypto key that cannot be exported. Pages only see them if someone exports.
- **People** (`needPerson`): profiles and relay lists come from the indexers first and from the default relays only for whoever is missing. What was looked up in the last six hours is taken from disk; `needPerson(pubkey, true)` asks anyway.
- **Timeline**: remembers which stretch of time is complete on disk (`range:<key>`), and paints only that. The record names whom it is complete for: whoever is followed later joins once their part is fetched (`holes`). After a reconnect a relay's answer may be cut off, so the rest is paged (`onagain`), up to 300 notes per relay; beyond that scrolling brings them. Notes that got there by way of a profile or a thread would otherwise hide a hole. Repeats by the same author, data for programs (`isNoise`) and reposts of notes nobody has are left out.
- **Packs** (`packs.ts`): `rankPacks` drops junk and ranks by freshness, description and subject, `vetPacks` looks whether the accounts are real and still write. The welcome screen starts both, so the groups are ready one tap later.
- **Content** (`content.ts`, `kinds.ts`): lists of topics at either end of a note are in `topics`, not in `tokens`. Quoted events of other kinds become a small card with a plain name for what they are.
- **Publish queue** (`publish-queue.ts`): survives restarts, waits while offline, retries each relay up to eight times, stops when a relay refuses for good.
- **Launch pictures** for iPhones are in `public/splash`, made by `scripts/splash.py`. They are not precached.
- **CSP** is added at build time in `vite.config.ts`: no inline scripts or style elements. React's `style` prop is fine.
- **Files of the build** (`part` in `vite.config.ts`): one script for each area (account, feed, messages …), one for the libraries and one for the app, about 16 instead of one for each screen. An update fetches about 12 files.
- **Service worker** (`src/sw.ts`): precaches the app and the generated avatars, serves every address below its folder from the cache, and keeps the mascot's animation sheets after their first use. The app asks for a new version at launch and when it comes back into sight; its files are fetched eight at a time. It starts by itself in the first seconds and out of sight, otherwise on a tap on Restart.

- **Media** (`src/features/media/`): a tap on any `MediaGrid` opens the full-screen viewer; pass `onOpen` only to do something else. Composers call `prepareMedia(file)` from `@/features/media/prepare` before `uploadBlob`: it turns, shrinks and re-draws photos, and blanks the location in MP4 video. This folder may be imported by other features.
- **Articles** (`src/lib/markdown.ts`, `src/features/library/`): Markdown becomes data, then React elements. Never markup, and in linear time.
- **Files in private messages** (`src/features/messages/files.ts`): encrypted before upload. Only a short list of picture and video types is shown; anything else is a download without its type, because a page opened from a `blob:` address would run as part of this app. Files of strangers load only after accepting.
- **Search** (`src/features/discover/search.ts`): this device first, then `SEARCH_RELAYS` (NIP-50). Relays that ignore the question are filtered out by matching again. Account keys typed into search are never sent.
- **Notifications** (`server/`, `src/features/account/push.ts`, end of `src/sw.ts`): the only backend, and optional. The app offers them unless `VITE_PUSH_SERVER` is empty, as it is in mock mode. `server/README.md` says how it works and how to deploy it. Its files run in Node without a build, so only types that can be erased.

## Hosting

- A static site in the folder `/yeti/`. `VITE_BASE` changes the folder; development runs at `/`. Paths inside the app never contain it: `src/lib/base.ts` adds and removes it (`href`, `fromHref`, `shareUrl`), `Link` and `nav` already use it. Files in `public/` need `import.meta.env.BASE_URL`.
- The build writes `404.html` (a copy of `index.html`, for deep links before the service worker is there) and `.nojekyll`.
- The origin is shared with other pages. Everything we store starts with `STORAGE_PREFIX`; never list or clear storage. `tests/e2e/journey.e2e.ts` checks this.

## Tests

- Unit: `tests/unit/helpers.ts` has `relay()`, `makeClient([urls])`, `someone()` (a person who can sign) and `until(check)`. No mocks: tests use the real client against the mock relay.
- `MockRelay` options: `latency`, `refuse(event)`, `requireAuth`. Look at `relay.received` and `relay.requests`, or call `dropConnections()`.
- `tests/e2e/journey.e2e.ts` walks through several features at once: first start to first answer, writing offline, shared origin, desktop.
- E2E: `test(name, async ({ open, shot, a, b, world }) => ...)` from `tests/e2e/harness.ts`. `open({ as, path, mode, dark, desktop })`; `touch(page)` gives real touch drags. Any console error fails the test. `world.notes` has the seeded notes by short name.
- Sample data is in `tests/mock-relay/seed.ts`. Ines, Otto and Noor write to relay B only, so a feed that shows them proves routing works.

## Not here yet

- The app name lives in `src/config-static.ts`. After changing it, rebuild. Do not change `STORAGE_PREFIX` after release.
