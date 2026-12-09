# Excalidraw for Dopame OS

[中文](README.md) | English

> Status: migration done, waiting for the organizers' review (2026-12-09). Packaged with acdev 1.2.3 (1.2.3-ces.7) (`acdev check`, `acdev build`); the 12 end-to-end tests passed twice in a row in the real runtime (see "End-to-end tests").

[Excalidraw](https://github.com/excalidraw/excalidraw), the hand-drawn style whiteboard, as a Dopame app: draw alone, or with several windows in one collaboration room; add images; make read-only share links. The collaboration server [excalidraw-room](https://github.com/excalidraw/excalidraw-room) is merged into the app's own backend, and room drawings, images and share links are stored on this computer, with no internet needed.

## Original project

| Item | Value |
|---|---|
| Project | Excalidraw (the whiteboard) and excalidraw-room (the collaboration relay) |
| Version | Excalidraw `master` at [`4372494`](https://github.com/excalidraw/excalidraw/commit/4372494) (2026-12-04). The contest list says to migrate master: excalidraw-app has no releases of its own |
| Submodule | `upstream/` points at that commit, unchanged; all changes are in `patches/` |
| License | MIT (see `LICENSE`, copied as is from Excalidraw). excalidraw-room is MIT too; `src/room.js` names its source in its header |

## Install

```sh
git clone --recursive https://github.com/0x00-Migration/app-excalidraw-Yyuan-J.git
cd app-excalidraw-Yyuan-J
bun install --frozen-lockfile   # installs socket.io, which the backend bundles (needs the network, first time only)
acdev build          # builds .acde/
acdev install        # installs into Dopame OS
```

Open the app and use it: no dependencies to add, no settings, no commands. The page is already built in `web/`, so `acdev build` needs neither Node.js nor pnpm; only socket.io, which the backend uses, has to be installed first with `bun install` (the organizers' CI also runs `bun install --frozen-lockfile` before `acdev build`).

To build the page again from source (needs Node.js and the network to install dependencies):

```sh
bun scripts/build.mjs   # upstream/ + patches/ -> web/
```

## What changed, and why

### How the app is put together

| Part | Files | What it does |
|---|---|---|
| Page | `web/` (built by `scripts/build.mjs`) | excalidraw-app's Vite build with the 8 patches in `patches/`. The config has `"public": "web"`, `"entry": "web/index.html"` |
| Backend | `src/server.js` | One process does the work of excalidraw.com's three services: the collaboration relay, room storage (Firebase Firestore and Storage before), share-link storage (json.excalidraw.com before) |
| Collaboration relay | `src/room.js` | excalidraw-room's socket.io relay, about 100 lines, merged into the backend |
| Agent actions | `src/page/actions.js` | Copied to `web/dopame-actions.js` at build time, one more module script of the page |
| Runtime CSS fix | `src/page/dopame.css` | Copied to `web/dopame.css` at build time. The Dopame runtime (acde 1.1.1-ces.4) drew the dialogs' backdrop (`position: fixed`) above the dialog, so dialogs looked grey and their buttons could not be clicked; with `position: absolute` the backdrop is below the dialog again |

### Patches (`patches/`, applied in order to `upstream/`)

| Patch | Change | Why |
|---|---|---|
| 0001 | Encryption with AES-GCM from [@noble/ciphers](https://github.com/paulmillr/noble-ciphers) | The page's `crypto.subtle` in Dopame has only `digest`, no AES-GCM. The key format is unchanged (the JWK `k`, 22 characters), the IV is 12 bytes and the tag follows the ciphertext, exactly as Web Crypto writes it. Compared in Node: with the same key and IV, both give the same ciphertext byte for byte and decrypt each other's |
| 0002 | `data/firebase.ts` calls the app's own backend; no Firebase SDK and no PWA (service worker, manifest) | The official storage is Firebase, which needs the network and an account. The function names stay, so nothing else changes. Share links use the same json.excalidraw.com API, implemented by the backend at `/api/v2/`; only the addresses changed |
| 0003 | "Stop session" asks in a dialog of the page instead of `window.confirm` | The runtime has no `window.confirm` |
| 0004 | "Open link…" in the menu and on the welcome screen: paste a room link or a share link | A window has no address bar to paste a link someone sent. Also adds `window.excalidrawDopame` for the agent actions and the tests |
| 0005 | Fonts from the app instead of a CDN; no analytics script; no Excalidraw+ promotion, sign-up links or "Export to Excalidraw+" | The app must not depend on the internet; Excalidraw+ is a paid website |
| 0006 | New feature "My boards" (see "New features") | |
| 0007 | A "New window" item in the main menu, calling `window.dopameOpenNewWindow` from the page script | There must be a place to open a second window for two windows in one room; the config declares the `open` capability too |
| 0008 | The confirm before delete, withdraw and overwrite in "My boards" is a plain dialog: the question and two buttons, the action (**Delete** / **Withdraw** / **Open**) and **Cancel** | It used the overwrite dialog of Excalidraw, which also shows the "Export to image / Save to disk / Export to Excalidraw+" blocks that have nothing to do with deleting |

### Backend API

The page and the backend share an origin (`http://acde.local`) and use only these fixed routes. Everything stored is encrypted by the page with the key after the link's `#`, which is never sent to the backend, as with the original services.

| Route | What it does |
|---|---|
| `GET /api/scenes/<room>` | Read a room's drawing `{ rev, scene: { sceneVersion, iv, ciphertext } }` |
| `PUT /api/scenes/<room>?rev=<n>` | Store a room's drawing. If another window stored one meanwhile (rev changed), it answers 409 with the newest; the page merges and stores again, as with Firestore's transactions before |
| `GET` / `PUT /api/files/<rooms or shareLinks>/<id>/<file>` | Images of rooms and share links |
| `POST /api/v2/post/`, `GET /api/v2/<id>` | Share links (the json.excalidraw.com API) |
| `GET /api/boards`, `GET` / `PUT` / `DELETE /api/boards/<id>` | New feature: saved boards |
| `DELETE /api/scenes/<room>`, `DELETE /api/v2/<id>` | New feature: deleting a room, withdrawing a share link |

Everything is in the app's data folder `ACDE_APP_DATA`: `scenes/`, `files/`, `links/`, `boards/`. Files are written to a temporary file and renamed, so a crash never leaves half a file.

### Bundled programs and how they talk

| Part | How it is bundled | Communication |
|---|---|---|
| Backend (run by Bun; socket.io is bundled into it) | `backend.entry: "src/server.js"` | The backend calls `listen(3002)`, which the runtime turns into the app's own socket. The page uses `fetch('/api/...')` and socket.io (`/socket.io/`, WebSocket) |

No other programs, nothing to install on the spot.

Memory: the app sets `heapMb: 1024` in `acde.config.jsonc`; the sandbox memory cap is 4 × heapMb, which is 4 GiB (FAQ Q19; 1 GiB without it).

## Core functions and how to check them

1. **Two windows join the same room: shapes and the pointer drawn in one appear live in the other**
   - Window A: welcome screen, "Live collaboration…" → "Start session" → "Copy link".
   - Window B (open Excalidraw again in Dopame): menu → "Open link…" → paste → "Open".
   - Check: A draws a rectangle and it appears in B at once; A moves the pointer and B shows it with A's name. Both show 2 people at the top right.
2. **Insert a local image in the room: the other window shows it too**
   - A drags an image onto the canvas (or uses "Insert image" in the toolbar).
   - Check: B shows the image. It is stored encrypted in the backend's `files/rooms/<room>/`.
3. **Close every window, open the app again, join with the same room link: what was drawn (images included) is still there**
   - Close A and B, open the app → menu → "Open link…" → paste the room link.
   - Check: the rectangle and the image are there.
4. **Make a read-only share link, clear the canvas, open the link in the app: the drawing comes back whole (images included)**
   - Top right "Share" → "Export to Link" → copy. Menu → "Reset the canvas". Menu → "Open link…" → paste.
   - Check: the shapes and the image are back.
5. **Stop collaborating in one window: after confirming, it keeps its drawing, and the other window no longer gets its changes**
   - In A, top right "Share" → "Stop session" → "Stop session" again in the dialog.
   - Check: A's drawing stays and no collaborators are shown; what A draws next does not reach B.

## New features

All in menu → "My boards…", in three tabs. Each has a UI, agent actions and end-to-end tests.

1. **My boards**: save the canvas under a name on this computer, then "Open" it from the list later. The same name replaces the board. Deleting asks first.
   - Check: draw two shapes → My boards → name `Week plan` → "Save" → clear the canvas, reopen the window → "Open" next to `Week plan` → the shapes are back.
   - Actions: `save_board`, `list_boards`, `open_board`, `delete_board`
2. **Recent rooms**: the rooms this app joined, with "Join" to go back in without looking for the link.
   - Check: start a session and stop it → "Recent rooms" lists the room → "Join" → back in the room.
   - Action: `list_recent_rooms`
3. **Delete a room**: "Delete" in "Recent rooms" removes the room's drawing and images stored on this computer; its link then opens an empty room.
   - Check: after deleting, `/api/scenes/<room>` answers 404 and the list no longer has it.
   - Action: `delete_room`
4. **My share links**: every read-only link made here, to "Copy" again or "Withdraw". Withdrawing deletes the link's drawing and images, so it opens nothing.
   - Check: make a share link → "Share links" → "Copy", and the clipboard has the link → "Withdraw" → `/api/v2/<id>` answers 404.
   - Actions: `list_share_links`, `revoke_share_link`

## Agent actions

`acde.config.jsonc` declares 18 actions, answered by the page through `acde:actions`. Each does what the same click in the window does.

| Action | What it does | Read only | Changes or deletes data |
|---|---|---|---|
| `get_scene` | What is on the canvas: elements by type, texts, images, whether in a room, the room link, number of people | yes | No |
| `add_shape` | Draw a rectangle, ellipse or diamond (with optional text), an arrow, a line or a text | no | No |
| `insert_image` | Put an image from this computer's Pictures, Downloads, Desktop or Documents folder (png, jpg, gif, webp, svg or bmp, at most 4 MB) on the board at x,y, for example `{"folder":"pictures","file":"trips/photo.png","width":200}`. Without width it is shown at its own width, at most 480. It only adds, nothing is replaced; for a file that does not exist the error lists the images in that folder | no | No |
| `clear_canvas` | Clear the canvas (can be undone in the window) | no | Yes: removes the canvas content |
| `start_collaboration` | Start a room and return its link | no | No |
| `join_room` | Join a room by its link | no | Yes: replaces the canvas content (joining an existing room resets the canvas and shows the room's drawing) |
| `stop_collaboration` | Leave the room, keeping this window's drawing | no | No |
| `create_share_link` | Make a read-only share link (images included) | no | No |
| `open_share_link` | Open a share link; it replaces the canvas | no | Yes: replaces the canvas content |
| `list_boards` | List the saved boards | yes | No |
| `save_board` | Save the canvas as a board | no | Yes: a board with the same name is overwritten |
| `open_board` | Open a board | no | Yes: replaces the canvas content (leaves the room first if in one) |
| `delete_board` | Delete a board | no | Yes: deletes a saved board |
| `list_recent_rooms` | List the recent rooms | yes | No |
| `delete_room` | Delete what this computer stores of a room | no | Yes: deletes the room's drawing and images |
| `list_share_links` | List the share links made here | yes | No |
| `revoke_share_link` | Withdraw a share link | no | Yes: deletes the link's drawing and images, so the link opens nothing |
| `open_new_window` | Opens a second window of the app (the same as the menu's "New window") | no | No |

Actions marked "Yes" carry `"destructive": true` in `acde.config.jsonc`; when the agent calls one, Dopame stops at a system confirm dialog first (FAQ Q22). The others run directly.

Bad arguments (an `add_shape` `type` not in the list, a board name that does not exist) answer the error `invalid_args`.

### How to test each action (for the agent review)

Call them in order on a freshly installed app. The end-to-end test `the action table of the README holds, step by step` makes these calls one by one and checks each result.

| Step | Action | Core function | Test data | Expected result |
|---|---|---|---|---|
| 1 | `get_scene` | Canvas | `{}` | `elements` is `0`, `collaborating` is `false` |
| 2 | `add_shape` | Drawing | `{"type":"rectangle","x":0,"y":0,"width":240,"height":120,"text":"Plan"}` | `added[0].type` is `rectangle`; `scene.elements` is `2` (the rectangle and its text); a rectangle saying Plan is on the canvas |
| 3 | `add_shape` | Drawing | `{"type":"arrow","x":260,"y":60,"width":160,"height":0}` | `scene.elements` is `3` |
| 4 | `add_shape` | Drawing | `{"type":"text","x":440,"y":50,"text":"Done"}` | `scene.elements` is `4`, `scene.texts` is `["Plan","Done"]` |
| 5 | `start_collaboration` | 1. Collaboration room | `{}` | `collaborating` is `true`, `roomLink` looks like `http://acde.local/#room=<20>,<22>`; the window shows the session |
| 6 | `stop_collaboration` | 5. Stop, keep the drawing | `{}` | `collaborating` is `false`, `elements` still `4` |
| 7 | `clear_canvas`, then `join_room` | 3. Join again with the room link, the drawing is there | `{"link":"<roomLink of step 5>"}` | `collaborating` is `true`; `get_scene` `elements` back to `4` |
| 8 | `stop_collaboration` | 5. Stop | `{}` | `collaborating` is `false` |
| 9 | `create_share_link` | 4. Read-only share link | `{}` | `link` looks like `http://acde.local/#json=<id>,<22>` |
| 10 | `clear_canvas` | 4. Clear the canvas | `{}` | `elements` is `0` |
| 11 | `open_share_link` | 4. Open the share link, the drawing comes back | `{"link":"<link of step 9>"}` | `elements` is `4`, `texts` is `["Plan","Done"]` |
| 12 | `save_board` | New: My boards | `{"name":"Plan"}` | `board.name` is `Plan`, `board.elements` is `4` |
| 13 | `clear_canvas`, then `open_board` | New: My boards | `{"name":"Plan"}` | `scene.elements` is `4` |
| 14 | `list_boards` | New: My boards | `{}` | one board: `Plan`, `4` elements |
| 15 | `list_recent_rooms` | New: Recent rooms | `{}` | one room, the room of step 5 |
| 16 | `list_share_links` | New: My share links | `{}` | one link, the link of step 9 |
| 17 | `revoke_share_link` | New: Withdraw a share link | `{"id":"<id of step 16>"}` | `links` is `[]`; the link opens nothing (`/api/v2/<id>` answers 404) |
| 18 | `delete_room` | New: Delete a room | `{"roomId":"<roomId of step 15>"}` | `rooms` is `[]`; `/api/scenes/<roomId>` answers 404 |
| 19 | `delete_board` | New: My boards | `{"name":"Plan"}` | `boards` is `[]` |
| 20 | `add_shape` | Errors | `{"type":"star"}` | error `invalid_args` |
| 21 | `open_new_window` | Two windows (core functions 1, 5) | `{}` | opens a second window in Dopame; the single-app session of `acdev test` cannot, and answers with an error that says why (`apps.open is not supported in this session`), not "forbidden" |

Inserting an image (core function 2) has no action: drag an image onto the canvas or use "Insert image" in the toolbar.

### The system agent can operate the UI

The agent works through the roles and names in the page's semantic tree (names below are for the English interface; the interface follows the system language):

- In the menu (the menu button has `data-testid` `main-menu-trigger`), **My boards…** and **New window** are `menuitem`s; **Open link…** and **Live collaboration…** are buttons on the welcome screen and in the menu; **Share** (top right) is a button.
- Collaboration dialog: **Start session** and **Stop session** are buttons; the in-page confirm before stopping is a `dialog` with its own **Stop session** button.
- The "Open a link" dialog (`dialog`): its text box is named **Link**, **Open** is a button; a bad link shows an `alert`.
- The "My boards" dialog (`dialog`): **Boards / Recent rooms / Share links** are `tab`s, and each page is a named region; there is a text box for the board name and a **Save** button; every saved board, room and share link is a `listitem` named after the board name, room id or link id, with **Open / Enter / Copy / Withdraw / Delete** buttons; the confirm for delete, withdraw and overwrite is an `alertdialog` with only the question and two buttons (**Delete** / **Withdraw** / **Open**, and **Cancel**); errors are shown as an `alert`.
- The canvas itself is a `<canvas>` and its shapes have no names; to draw, clear or read the canvas the agent uses the actions above (`add_shape`, `clear_canvas`, `get_scene`), never pixel-coordinate mouse moves.

The end-to-end tests (`e2e/app.e2e.ts`) find controls by these roles and names.

## End-to-end tests

`e2e/app.e2e.ts` runs in the real runtime; each test starts with an empty data folder:

| Test | What it checks |
|---|---|
| A room keeps its drawing (images included) after the window reopens | Start a session in the UI; drag in an image; the image is stored encrypted in the backend; clear the window's storage, reopen, join with "Open link…": the 3 elements and the image are back |
| A share link brings the whole drawing back (images included) | Make a link, clear the canvas and local storage, paste it in "Open link…": elements and image are back |
| The open-link dialog's message | A URL that is neither a room nor a share link gets "This is not an Excalidraw room link or shareable link." |
| Stopping a session | "Stop session" asks in a page dialog first; then the window is out of the room, the drawing stays and the dialogs are closed |
| Agent actions | Draw, start and leave a room, share, open the link, join the room, bad arguments |
| New: My boards | Save in the UI, open after the window reopens, deleting asks first |
| New: Recent rooms and deleting a room | The room is listed; after deleting, the backend answers 404 |
| New: Share links | Copy from the list to the clipboard; after withdrawing, the backend answers 404 |
| New features' actions | Save, open and delete boards, list and withdraw links, list and delete rooms |
| Agent inserts a local image | Put the test photo in Pictures/trips and call `insert_image`: one more image on the canvas, its data loaded; the rectangle drawn before stays; a missing file or a non-image answers `invalid_args` |
| Action table | The calls of "How to test each action" one by one; each result is as the table says |
| New window | **New window** in the main menu has a name; clicking it and calling `open_new_window` never answer "forbidden" (`acdev test` answers "not supported") |

```sh
acdev test
```

**Two windows**: `acdev test` runs one app window and cannot open a second (`apps.open is not supported in this session`). So the "other window" half of core functions 1 and 5 was checked with two browser tabs on the same backend: one tab started a session and drew a rectangle, the other joined with the room link and showed the rectangle and both avatars at once. Both windows go through the same backend, storage and encryption that the tests above cover.

## Differences from the original

- The collaboration relay, room storage and share links are in the app's own backend, for the windows on this computer; collaborating with people on excalidraw.com is not possible. Links and the encryption format are the same as before.
- No Firebase, PWA, analytics or Sentry, and no Excalidraw+ promotion, sign-up or export.
- Fonts come with the app, not from a CDN.
- AES-GCM is done in JavaScript (@noble/ciphers), not with the browser's Web Crypto.
- "Open link…" and "My boards" are new.

## Known issues

- **A second window does not open in the VM either**: checked in a VM on the `dopameos-20261205` image, even apps that declare the `open` capability (trek, agar-io-clone) get no second window from `open`; the platform closes the only window and opens it again (a platform issue, not the app's). This app declares `open` too (`capabilities.open` in the config), has **New window** in the main menu and the `open_new_window` action, and on this image it does not open a second window either. So the parts of core functions 1 and 5 that need a second window were not checked with two real windows; the sync between two windows was checked with a second client of the same backend (two browser tabs on one backend, by hand); in `acdev test` each core function is checked from one window through the same backend, store and encryption, see "End-to-end tests".
- "Text to diagram" (AI) uses excalidraw.com's AI service, which needs the internet; it was not changed.
- Data: closing and reopening the app keeps its data (the boards, room scenes, images and share links in the app data folder). Verified in a Dopame VM (image dopameos-20261205: the data was there after quitting the app and after restarting the session). Memory: without heapMb the cap is 1 GiB, with heapMb: 1024 it is 4 GiB (FAQ Q19); this app sets `heapMb: 1024`, so the cap is 4 GiB.
- After a window closes, a room link is found again only in "My boards › Recent rooms" or wherever it was saved: there is no address bar and no browser history.

## AI tools

- Kiro (Claude): wrote the backend, the patches, the agent actions, the end-to-end tests and this README; each step was tested in the real runtime.
