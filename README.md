# Saveur Helper

A small tray app that runs Saveur **Smart Apply** in your own Google Chrome, on your own computer. Sites that turn away cloud browsers
see your normal connection and a real Chrome, so more applications go through. Saveur's server still decides what to fill; the helper
only carries out each step and reports what it sees.

## How it works

1. In Saveur: Smart Apply > Where applications run > **My computer** > **Get a code**.
2. In the helper: type the code once. The helper keeps a device token (encrypted by the operating system) and nothing else.
3. When an application is due, the helper starts Chrome with its own private profile (your everyday profile is never touched), off-screen,
   and carries out the server's steps. A site you sign in to once stays signed in in that profile.
4. If a check, sign-in, sign-up or code needs you, Chrome comes forward with a blue bar. Do it, and Saveur carries on by itself.

The helper never reads or sends passwords or codes. It only runs a fixed list of steps (see `OPS` in `src/poller.js`), only on the one
employer page of the job in hand, and only opens `https://` pages.

## Build

```
npm install
npm run sync-scripts      # copies snapshot.js / combo_options.js from ../Saveur-Backend (the server checks they match)
npm start                 # run it
npm run dist:mac          # .dmg / .zip in dist/   (sign + notarize with your Apple Developer ID: CSC_LINK, APPLE_ID, ...)
npm run dist:win          # .exe installer         (sign with your code-signing certificate)
npm test
```

Upload the installers somewhere public and put the links in Admin > Config > auto_apply (`helper_download_mac`, `helper_download_windows`).
Bump `version` in `package.json` for every release; `helper_min_version` in the same place blocks old versions.

Needs Google Chrome (or Microsoft Edge on Windows) installed. `SAVEUR_API` overrides the server address for testing.
