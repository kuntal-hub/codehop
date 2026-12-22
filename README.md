# Codehop

Instant text/code sharing rooms: chat plus shared editor tabs, joined by code, link or QR code.
No accounts and no database: everything lives in the server's memory and disappears with the room.
Files shared in chat are never stored: with a direct connection they don't touch the server, and
with the relay the server only passes the encrypted bytes along a piece at a time without keeping
them (see [Files in chat](#files-in-chat)). See [SPEC.md](SPEC.md) for the full specification.

- **Frontend:** React SPA (`apps/web`), deployed as static files to Vercel or Netlify.
- **Backend:** Node 22 HTTP + WebSocket server (`apps/server`), deployed to Render's free tier.

## Local development

Requirements: Node 22+, pnpm 10 (`corepack enable` installs the version pinned in `package.json`).

```sh
pnpm install
pnpm dev          # server on :8787, web on :5173
```

Open http://localhost:5173. To try it from a phone on the same Wi-Fi, open
`http://<your computer's LAN IP>:5173` and add that origin to `ALLOWED_ORIGINS` (see
`apps/server/.env.example`). The camera QR scanner needs HTTPS, so it only works on localhost and
on the deployed site.

| Command                     | What it does                                  |
| --------------------------- | --------------------------------------------- |
| `pnpm typecheck`            | TypeScript (strict) across all packages       |
| `pnpm lint` / `pnpm format` | ESLint / Prettier                             |
| `pnpm test`                 | Unit + server integration tests (Vitest)      |
| `pnpm test:e2e`             | Playwright E2E (starts server and web itself) |
| `pnpm build`                | Production builds (`apps/*/dist`)             |

The first E2E run needs the browser: `pnpm exec playwright install chromium`.

## Solo mode and offline

**Start coding** on the home screen opens a solo workspace at `/solo`: the same editor, with no
room, no chat and no server. It never contacts the backend, so it works while the free Render
service is asleep, and it works offline.

- **What is stored where:** everything stays in this browser's IndexedDB. The tab list lives in the
  `codehop-solo` database; each tab's text lives in its own `codehop-solo-tab-<id>` database.
  Nothing is sent anywhere until you use **Share**, which turns the solo tabs into a new room and
  leaves the solo workspace as it was.
- **One tab at a time:** the workspace is open in one browser tab at once; another tab offers to
  take it over.
- **Offline:** a service worker precaches the whole app (about 19 MB, mostly Monaco) on the first
  online visit, so `/solo` then opens with no network. A new version is installed in the
  background and takes over once all Codehop tabs are closed. Rooms still need the network.
- **Safari:** it deletes the site data of websites you haven't visited for 7 days, unless the site
  is added to the Dock or Home Screen (Install app). Export your solo tabs (ZIP or Markdown) if
  they matter.
- **Clearing it:** **Discard** (in Settings, or from the command palette) deletes all solo tabs
  from this device. Clearing the site's data in the browser does the same, and also removes the
  offline copy of the app.

## Chat mode (phones)

On a small screen a room can be just its chat: a full-screen conversation with no code, status bar
or navigation. Turn it on with **Chat mode** at the top of the Chat view, or in the settings under
More (**Open rooms in chat mode**). It is a personal setting, kept in this browser: every room you
join on that phone then opens in chat mode. **Exit** at the top right goes back with one tap, for
this room only; the switch in the settings turns it off for good.

- **Swipe a message right** to reply to it.
- **Touch and hold** a message for Reply, Copy text, Edit and Delete (the host can delete anyone's).
- **Tap the names** at the top to see who is here and to invite people.
- While someone is writing, moving dots appear where their message will be.

## Message status

Your own messages show how far they have got. Point at the ticks (or, in chat mode, touch and hold
the message) to see who has received and read it.

| Mark           | Meaning                                                                               |
| -------------- | ------------------------------------------------------------------------------------- |
| Clock          | Waiting to send (you're offline).                                                     |
| One tick       | The room has it.                                                                      |
| Two ticks      | Everyone who was in the room when you sent it has received it.                        |
| Two blue ticks | All of them have had it on screen, in the window they were using, with the chat open. |

Someone who went offline without receiving a message isn't waited for. The server keeps only two
times per person (received up to, read up to), for as long as the room exists.

## Emoji and voice messages

The smiley in the chat box opens the emoji picker: search, groups and the ones you used last (kept
in this browser). With nothing written, the microphone takes the place of the send button: tap it
to record, then send the recording or throw it away. A voice message is up to 10 minutes long and
is a file like any other (see [Files in chat](#files-in-chat)), so others can load it only while
your page is open. The microphone is on only while the recording bar shows.

## Chat from the terminal

| Command                     | What it does                                                                                                             |
| --------------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| `say <message>`             | Sends a message.                                                                                                         |
| `chat tail`                 | Live chat: shows messages as they arrive, and what you type is sent. `/reply`, `/clear`, `/help`, `/quit`; Ctrl+C stops. |
| `chat log [count]`          | Shows the latest messages with their reply numbers.                                                                      |
| `reply <number> <message>`  | Replies to a message. Numbers count back from the newest: 1 is the latest, 2 the one before it.                          |
| `clear chat` (`chat clear`) | Clears the chat history for you only, after asking (`-y` skips the question).                                            |

Reply numbers shift as messages arrive, but hold still while you type a reply. Clearing hides the
messages in your chat panel, chat mode and terminals, also after a reload; others keep theirs, and
an export of the room still contains them.

## Files in chat

In a room you can share a file in chat: the paperclip in the chat box, dragging a file onto the
chat panel, pasting a file into the chat box, or **Share a file in chat…** in the command palette.
Everyone sees a card with the file's name and size and can download it. Any file type, up to 25 MB,
at most 5 files at a time.

**Pictures and videos show in the chat** (PNG, JPEG, GIF, WebP, AVIF, BMP; MP4, WebM, Ogg and MOV
where the browser can play them). They load by themselves when they come into view, and stay for as
long as your page is open, also after the sender has left. SVG files stay cards, because they can
contain code.

**Settings → Files in chat** (kept in this browser, the same for every room):

- **Show pictures and videos:** turn it off to load each one, and each voice message, only when you
  tap it.
- **Download new files automatically** (off at first): saves files others share while you're in the
  room to your downloads folder. Pick the file types and the largest size. Voice messages and files
  from before you joined are left out. The browser may ask once to allow several downloads.

**Codehop never stores a file.** The file stays in the sender's open page and goes straight to
each person who downloads it. The server only introduces the two browsers to each other and keeps
the card (name, size, type and a fingerprint), the same way it keeps chat text. The file itself is
checked against the fingerprint after it arrives, and discarded if it doesn't match.

- **Sender must stay:** the file is available while the sender's page is open and in the room. If
  they close it, reload or leave, the card says "No longer available" and they have to share the
  file again. **Stop sharing** removes the card for everyone.
- **Browser to browser (WebRTC):** the normal path. It is fast and uses none of the server's
  bandwidth. The two browsers use a STUN server to find a route to each other. By default that is
  Cloudflare's public one (`stun:stun.cloudflare.com:3478`), which only helps with connecting and
  never sees the file, but it does learn your browser's IP address (as Cloudflare, which sits in
  front of the server, already does). Set `VITE_STUN_URLS` (comma-separated, see below) to use
  other STUN servers, or leave it empty to use none. Codehop can't run its own STUN or TURN server on Render's free
  tier.
- **Your IP address:** two browsers that connect directly can see each other's IP addresses. This
  only happens between a downloader and the person who shared that file, never between everyone
  in the room. Pictures, videos and voice messages load by themselves, which counts as downloading:
  if this matters to you, turn off **Show pictures and videos**, and don't share or download files.
- **Through Codehop's server (fallback):** if a direct connection can't be made within 10 seconds
  (strict firewalls, some mobile networks) or breaks, the download starts over through the server,
  which passes the bytes along a piece at a time without keeping them: no file content, name or size
  is logged. The pieces are encrypted in the two browsers, so the server cannot read them, and the
  card says "via Codehop's server, encrypted". The server limits relays to 20 at a time (4 per IP
  address) and closes any that stall.
- **An honest limit:** the two browsers agree on the encryption key through Codehop's server, the
  same way WebRTC's own encryption is set up. So the encryption keeps the server from reading or
  keeping what it passes along as it is built, but it would not stop a server that had been changed
  to tamper with that key exchange. There is no separate check between the two people.
- **Secure pages only:** sharing needs the browser's Web Crypto, which exists only on HTTPS pages
  and `localhost`. On a plain `http://` address (such as the phone-on-the-LAN testing above) the
  paperclip, drop target and palette entry are turned off, and **Download** is disabled, with
  "Sharing files needs a secure (https) page." The deployed site is HTTPS, so this only matters in
  local testing.
- **Exports:** a chat export lists a shared file as a line of text such as `📎 notes.txt (12 B)`.
  The file itself is never part of an export, and importing an export brings that line back as a
  plain text message.

## Markdown preview

A Markdown tab (`.md`) has a preview button next to its language, also **Markdown: Toggle
preview** in the command palette and Ctrl/Cmd+Shift+V (on other tabs that key stays the browser's
paste-as-plain-text). On a computer the preview opens beside the editor and scrolls with it; on a
phone the button switches between editing and the preview. It updates live as anyone types, and
whether it is open is your own choice, never shared with the room. It follows chat's safety rules:
raw HTML is not rendered, unsafe links are removed, and images are shown as links instead of being
loaded (loading them would reveal every viewer's IP address to the image's host).

## Notifications

Invites, join requests (for the host), chat messages, replies to you, shared files, becoming host
and the room ending all go through one notification system, with no outside service:

- **In the app:** a toast while you're looking at Codehop. Chat only notifies while the chat isn't
  on screen or you're in another window, and never for history that arrives in the first 10
  seconds after joining (a restored or imported room).
- **Browser notifications:** turn them on from the bell or in Settings (the browser asks for
  permission then, never before). They appear only while a Codehop tab is open, for example in the
  background; once every Codehop tab is closed nothing arrives, because there is no push service.
  On Android they go through the installed app's service worker; on iPhone they need the installed
  app.
- **The bell** in the status bar keeps the last 50 notifications of this page (nothing is stored),
  with **Clear all**, **Do not disturb** (lists only; invites and join requests still toast because
  they expire) and the browser switch. Settings also has **Chat messages: All / Replies to me /
  Off**.

## Deploying

You need the code in a GitHub (or GitLab/Bitbucket) repository, and free accounts on Render and on
Vercel or Netlify. The order matters, because each side needs the other's address:

1. Deploy the **backend on Render** and note its URL.
2. Deploy the **frontend on Vercel or Netlify**, pointing it at that URL.
3. Tell the backend the **frontend's URL**, so it accepts connections from it.
4. Run the **checks** below.

### 1. Backend on Render

The repo's [`render.yaml`](render.yaml) describes the service (free plan, Node 22 from `.nvmrc`,
health check, environment variables), so there is almost nothing to type.

1. Push the repo to GitHub.
2. In the Render dashboard choose **New → Blueprint** and select the repository. Render reads
   `render.yaml` and shows one web service, `codehop-server`.
3. Render asks for **`ALLOWED_ORIGINS`**. If you already know your frontend's address (for Vercel it
   is usually `https://<project-name>.vercel.app`), enter it. Otherwise enter
   `http://localhost:5173` for now; you'll replace it in step 3.
4. Click **Deploy Blueprint** and wait for the first deploy to go live (a few minutes).
5. Copy the service URL from the top of its page, e.g. `https://codehop-server-ab12.onrender.com`,
   and open `<that URL>/health`. You should see `{"ok":true,"bootId":"…","uptimeSec":…}`.

`HOST_SECRET_KEY` is generated by Render. Leave it alone: it lets the host keep their role after
the server restarts. To deploy somewhere closer to your users, change `region:` in `render.yaml`
(oregon, ohio, virginia, frankfurt or singapore) **before** creating the Blueprint; Render can't
move an existing service to another region.

### 2a. Frontend on Vercel

1. In Vercel choose **Add New → Project** and import the repository.
2. Set **Root Directory** to `apps/web`. Vercel picks up [`apps/web/vercel.json`](apps/web/vercel.json)
   (Vite, `pnpm build`, output `dist`, and the rewrite that makes `/r/…` and `/room/…` links work).
   Keep "Include files outside the root directory in the Build Step" on: the app uses
   `packages/shared`.
3. Under **Environment Variables** add `VITE_SERVER_URL` = your Render URL from step 1.5 (no
   trailing slash).
4. Click **Deploy**, then note the production address, e.g. `https://codehop.vercel.app`.

### 2b. Frontend on Netlify (instead of Vercel)

1. In Netlify choose **Add new site → Import an existing project** and pick the repository.
   [`netlify.toml`](netlify.toml) fills in the settings (base `apps/web`, `pnpm build`, publish
   `dist`, Node 22); [`apps/web/public/_redirects`](apps/web/public/_redirects) makes room links work.
2. Before the first deploy, add the environment variable `VITE_SERVER_URL` = your Render URL.
3. Deploy, then note the site address, e.g. `https://codehop.netlify.app`.

`VITE_SERVER_URL` is built into the JavaScript. If you change it later, redeploy the frontend.

### 3. Connect the two

In Render, open `codehop-server` → **Environment**, set `ALLOWED_ORIGINS` to the frontend
address exactly as the browser shows it (`https://…`, no path), and save. Render restarts the
service. Several addresses can be listed, separated by commas, for example a custom domain plus the
`*.vercel.app` one.

Preview deployments (Vercel/Netlify branch previews) get their own addresses. They can't connect
unless you add those addresses too.

### 4. Checks after deploying

**It works:** open the frontend, create a room, and join it from a second browser or a phone (by
link, code or QR). The first visit after a quiet period shows "Waking server (~1 min)": that is
Render's free tier starting up.

**Check the client IP** (needed once, so hosts see real IPs and people can't fake them). Render's
docs don't say how it fills `X-Forwarded-For`, so look at it:

1. In Render → Environment, add `ENABLE_IP_DEBUG` = `1` and save.
2. Run both of these (use your Render URL):

   ```sh
   curl https://codehop-server-ab12.onrender.com/debug/ip
   curl -H "X-Forwarded-For: 6.6.6.6" https://codehop-server-ab12.onrender.com/debug/ip
   ```

3. In both answers, `chosenIp` must be **your** public IP address (the one your router shows, or
   that any "what is my IP" search shows), and never `6.6.6.6`.
   - If it is, keep the current value. On Render (checked 2026-12-14) the header reads
     `<your IP>, <Cloudflare edge>, <Render internal>`, so `render.yaml` sets `TRUST_PROXY_HOPS=3`.
   - If not, find your IP in the `xForwardedFor` list of the second answer and count its position
     from the right (right-most = 1). Set `TRUST_PROXY_HOPS` to that number and repeat.
   - If your IP isn't in `xForwardedFor` at all, keep the output and open an issue: the server
     needs a code change for this host.
4. Remove `ENABLE_IP_DEBUG` again.

The endpoint only ever describes the request it answers: nobody can see anyone else's IP with it.

**Keyboard shortcuts:** in a room, try `Ctrl+Shift+P` (command palette) and `Ctrl+Shift+C` (copy
the last chat message) in your browsers; `Cmd` instead of `Ctrl` on a Mac. Some browsers keep these
for themselves (Chrome/Edge's DevTools inspector, Firefox's private window). If they do, `F1` and
`Alt+Shift+C` do the same.

**Sleeping (optional):** a free Render service sleeps after 15 minutes without HTTP requests or
WebSocket messages. A visible Codehop tab keeps it awake on purpose; a hidden tab disconnects
itself after 10 minutes so it doesn't. Render's **Events** tab shows when the service spins down.

## What the free tier means

- The server sleeps when nobody is using it and takes about a minute to wake up.
- Render can restart it at any time, which wipes its memory. Browsers that were in a room put it
  back (chat, tabs, settings) when they reconnect within `RESTORE_WINDOW_SEC` (10 minutes) of the
  restart.
- 512 MB of RAM: `CONTENT_BUDGET_MB` (200 MB of chat and tab text across all rooms) and
  `MAX_ROOMS` (200) keep the server inside it. When the budget is full, new content is refused with
  a friendly message.
- One always-on free service uses about 744 of the 750 free instance hours Render gives each
  workspace per month, so don't run a second free service in the same workspace.

## Environment variables

**Server** (`apps/server`, set in Render; defaults in `apps/server/.env.example`):

| Variable                    | Default                  | Meaning                                                                                           |
| --------------------------- | ------------------------ | ------------------------------------------------------------------------------------------------- |
| `PORT`                      | 8787 (Render sets 10000) | Port to listen on.                                                                                |
| `ALLOWED_ORIGINS`           | localhost dev origins    | Frontend addresses allowed to connect, comma-separated.                                           |
| `HOST_SECRET_KEY`           | random per start         | Key (32+ characters) that lets hosts keep their role after a restart. Generated by `render.yaml`. |
| `TRUST_PROXY_HOPS`          | 0 (3 in `render.yaml`)   | How many proxies add to `X-Forwarded-For`; 0 uses the socket address. See "Check the client IP".  |
| `MAX_ROOMS`                 | 200                      | Rooms open at once.                                                                               |
| `ROOM_IDLE_TTL_SEC`         | 300                      | An empty room is deleted after this long.                                                         |
| `RESTORE_WINDOW_SEC`        | 600                      | After a restart, how long browsers may restore their rooms.                                       |
| `ROOM_CREATE_LIMIT_PER_MIN` | 5                        | Rooms one IP may create per minute.                                                               |
| `CONTENT_BUDGET_MB`         | 200                      | Chat and tab text kept in memory across all rooms.                                                |
| `LOG_LEVEL`                 | info                     | `info` or `silent`. Logs never contain chat or tab contents, or file names.                       |
| `ENABLE_IP_DEBUG`           | 0                        | `1` turns on `GET /debug/ip` for the IP check above. Turn it off afterwards.                      |
| `ENABLE_TEST_RESET`         | 0                        | Local E2E tests only. The server refuses to start with it on Render.                              |

**Web** (`apps/web`, set in Vercel/Netlify):

| Variable          | Default                         | Meaning                                                                                         |
| ----------------- | ------------------------------- | ----------------------------------------------------------------------------------------------- |
| `VITE_SERVER_URL` | `http://<page's host>:8787`     | Backend URL, e.g. `https://codehop-server-ab12.onrender.com`.                                   |
| `VITE_STUN_URLS`  | `stun:stun.cloudflare.com:3478` | STUN servers for direct file transfers, comma-separated. Empty means none. See "Files in chat". |

## Troubleshooting

- **"Waking server" for more than two minutes:** open the Render URL's `/health` in a tab. If that
  doesn't answer either, check the service's **Logs** and **Events** in Render.
- **The page loads but never connects:** `ALLOWED_ORIGINS` doesn't match the frontend address
  (check `https` and the exact domain), or `VITE_SERVER_URL` is wrong or was changed without
  redeploying the frontend. The browser console shows the failing request.
- **Room links (`/r/…`) show a 404:** the SPA rewrite is missing. On Vercel, check that Root
  Directory is `apps/web`; on Netlify, that the base directory is `apps/web`.
- **Every person shows the same IP to the host:** `TRUST_PROXY_HOPS` is wrong; run the IP check.
- **Render build fails at `corepack enable`:** change the start of `buildCommand` in `render.yaml`
  to `npm install -g pnpm@10.28.1 &&` and redeploy.

## Layout

```
apps/web         Vite + React SPA
apps/server      Node HTTP + WebSocket server (all state in memory)
packages/shared  Zod protocol, constants, room-code utils, export format
e2e/             Playwright tests
render.yaml      Render Blueprint (backend)
netlify.toml     Netlify settings (frontend); Vercel's are in apps/web/vercel.json
```
