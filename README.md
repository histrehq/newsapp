# newsapp

A desktop reader for Hacker News (Electron, Svelte 5, TypeScript, SQLite) that
distils a discussion into what was said. What it is for and how it is built:
`SPEC.md`. Developed on macOS; it also runs on Linux (see below).

## Commands (run from `newsapp/`)

```console
npm install        # once
npm run dev        # run the app with hot reload
npm run build      # build into out/
npm start          # run the built app
npm run check      # type-check the UI and the main and data processes
npm test           # unit tests (validator, prompt, prices, the model call against a local stand-in)
npm run smoke      # after a build: drive the app through its views, screenshots in test-results/
```

`npm run smoke` reads live Hacker News and uses a stand-in for the model
(`NEWSAPP_FAKE_MODEL=1`), so it needs the network but no key.

## Install it as an app

The `Makefile` wraps the commands above (`make help` lists them) and adds the
build that is installed:

```console
make setup         # once: npm install
make install       # build, install and start the app
make uninstall     # remove it; its data stays
```

`make install` works out the platform from the machine it runs on; say it
yourself with `make install PLATFORM=mac` or `PLATFORM=linux`. The app is
built where it is installed, because the SQLite module is per platform, so a
platform other than the machine's is refused.

- **macOS**: `/Applications/newsapp.app`, signed with a Developer ID identity
  if the keychain has one. The first start asks once for the keychain item
  that holds the API key, if a development build saved it; choose Always
  Allow. Without a signing identity it asks again after every install.
- **Linux**: `~/.local/opt/newsapp`, a launcher at `~/.local/bin/newsapp` and a
  menu entry; no root needed. If the app stops at once and says the SUID
  sandbox helper is not configured (Ubuntu 24.04 does this), run
  `make sandbox`, which uses sudo, after each install.
- `APP_DIR=` and `PREFIX=` change where it goes; `LAUNCH=0` installs without
  starting it.

The installed app and `npm run dev` use the same data directory.

## Linux (Debian, Ubuntu)

Needs Node 22 or newer. Debian's own package is older (18 on Debian 12, 20 on
13), so take Node from NodeSource or nvm.

```console
# Libraries Electron needs. A desktop install has most of them already.
sudo apt install libgtk-3-0 libnss3 libasound2 libgbm1 libxss1 \
  libatk-bridge2.0-0 libdrm2 libxkbcommon0 libcups2 libxcomposite1 \
  libxdamage1 libxrandr2 libpango-1.0-0 libcairo2 libatspi2.0-0

# A keyring, where the API key is kept. GNOME and KDE desktops run one already.
sudo apt install gnome-keyring libsecret-1-0

npm install
npm run build
npm start
```

- No compiler is needed: the SQLite module comes prebuilt for x64 and arm64.
- `npm install` also fetches Electron itself, a large download. If a start fails
  with "Electron uninstall" or "Electron failed to install correctly", that
  download did not finish: run `node node_modules/electron/install.js`.
- Without a running keyring the app cannot keep the API key: Settings says
  "The key could not be saved." Log in to a desktop session that unlocks
  gnome-keyring or KWallet.
- Data is in `~/.config/newsapp/`.
- Checked so far: Debian 12 on arm64 with Node 22 and 26, in a container with
  a virtual display (the steps above, unit tests, `npm run smoke`, saving a
  key with gnome-keyring, and `make install` with the installed app then
  started). Not yet checked: x86-64, a real desktop's window frame, Wayland,
  `make sandbox`.

## Driving the running app

Run from the source tree, the app listens on `127.0.0.1:9333` for the Chrome
DevTools Protocol (`NEWSAPP_DEBUG_PORT` changes the port; `0` turns it off; a
packaged build listens only when the variable is set). Anything on this
machine can connect to that port and read or drive the window. `tools/ctl.mjs`
uses it:

```console
node tools/ctl.mjs state                  # what the window is showing
node tools/ctl.mjs shot /path/to/file.png # screenshot of the live window
node tools/ctl.mjs slot 1                 # show the edition before the latest (0 is the latest)
node tools/ctl.mjs open 50968353 digest   # open a story in a view
node tools/ctl.mjs distil 50968353        # run the model on a thread and wait
node tools/ctl.mjs edition --replace      # make the shown edition again (after a prompt change)
node tools/ctl.mjs press j j x            # key presses
node tools/ctl.mjs call digest.get 50968353
node tools/ctl.mjs call page.info 50968353   # the whole page saved for a story: source, size, when
node tools/ctl.mjs eval 'app.stories.length'
```

`distil` and `edition` call the model with the key saved in the app. A change
to `src/data/` or `src/main/` needs the app restarted; the UI reloads by
itself.

## Where things are

- `src/main/` — windows, the API key (encrypted with the OS keychain or
  keyring), the isolated view for original article pages.
- `src/data/` — the data process: SQLite (`db.ts`), Hacker News (`hn.ts`),
  article extraction (`article.ts`), the prompt (`prompt.ts`), the model call
  (`model.ts`), the check of the model's reply (`validate.ts`), grouping
  stories into topics (`topics.ts`).
- `src/preload/` — the bridge the page uses to reach the other two.
- `src/renderer/` — the UI. State is in `src/lib/state.svelte.ts`, one file
  per view in `src/views/`.
- `src/shared/types.ts` — the shapes all three share, and the list of calls
  the page can make.

## Data on disk

`~/Library/Application Support/newsapp/` on macOS, `~/.config/newsapp/` on
Linux: `newsapp.db` (the cache, digests and settings) and `model-key.bin` (the
API key, encrypted). Set
`NEWSAPP_USER_DATA` to use another directory.

Changing the prompt: edit `src/data/prompt.ts` and raise `PROMPT_VERSION`; it
is stored with every digest.
