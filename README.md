# FreeClaim

A browser extension that quietly claims free games from **Epic Games**, **GOG**, **Steam** and **Prime (Amazon Luna)**, and keeps a history of everything it claimed. Built for Mac, and it works on Windows and Linux too.

It is based on how [vogler/free-games-claimer](https://github.com/vogler/free-games-claimer) works (the tool that
[Alawal/free-games-claimer_automation](https://github.com/Alawal/free-games-claimer_automation) launches), but it runs inside the browser you already use. There's no Node, no Playwright, nothing that boots your computer and no windows in your way.

---

## Install

There are two ready-to-load folders in this repo:

| Folder | Use it for |
|---|---|
| `chrome/` | Chrome, Brave, Microsoft Edge, Arc, Opera, Vivaldi (any Chromium browser) |
| `firefox/` | Firefox |

First, download the repo: **Code → Download ZIP** on GitHub, then unzip it. Or clone it:
`git clone https://github.com/yashmaybelikestocode/FreeClaim.git`

Keep the folder somewhere permanent, such as `~/Desktop/github projects/FreeClaim`. The browser loads the extension from that folder, so moving or deleting it removes the extension.

### Google Chrome
1. Go to `chrome://extensions`.
2. Turn on **Developer mode** (switch in the top right).
3. Click **Load unpacked** and select the **`chrome`** folder.
4. Click the puzzle-piece icon in the toolbar, then the pin next to **FreeClaim** so its icon stays visible.

### Brave
1. Go to `brave://extensions`.
2. Turn on **Developer mode** (top right).
3. Click **Load unpacked** and select the **`chrome`** folder.
4. Pin it from the puzzle-piece icon.

> Brave Shields don't block FreeClaim. If a store page acts oddly, set Shields to *down* for that store only.

### Microsoft Edge
1. Go to `edge://extensions`.
2. Turn on **Developer mode** (left sidebar).
3. Click **Load unpacked** and select the **`chrome`** folder.

### Arc / Opera / Vivaldi
Open the browser's extensions page (`arc://extensions`, `opera://extensions`, `vivaldi://extensions`), turn on **Developer mode**, click **Load unpacked** and select the **`chrome`** folder.

### Firefox

**Option A: quick test.** Firefox removes it when it restarts.
1. Go to `about:debugging#/runtime/this-firefox`.
2. Click **Load Temporary Add-on…**.
3. Select the file **`firefox/manifest.json`**.

**Option B: permanent install.** You sign it once, for free and privately.
1. Make a free account at addons.mozilla.org, then go to **Developer Hub → Manage API Keys** and generate a key and secret.
2. In Terminal:
   ```
   cd firefox
   npx web-ext sign --channel=unlisted --api-key=YOUR_KEY --api-secret=YOUR_SECRET
   ```
3. A signed `.xpi` file appears in `firefox/web-ext-artifacts/`. Drag it into a Firefox window and click **Add**.

If the FreeClaim popup in Firefox shows an **Allow site access** button, click it once.

### Safari
Not supported. Safari needs extensions packaged through Xcode and the App Store. Use Chrome, Brave or Firefox.

---

## First-time setup (every browser)

1. In the **same browser** you installed FreeClaim in, sign in once to:
   - store.epicgames.com
   - gog.com
   - store.steampowered.com
   - luna.amazon.com (your Prime account)
2. Click the FreeClaim icon and make sure **Auto-claim** is switched **on** (it is by default). Switching it on also runs a check straight away.
3. Any store still showing a yellow **Sign in…** link isn't signed in yet. Click the link, sign in, then press **Run now**.
4. For Prime games that go to Epic, link your Epic account on Luna once. Until you do, those games show as **Needs you · link account**.

After that you don't need to press anything. With Auto-claim on, FreeClaim checks when the browser starts and every 12 hours while it's open.

---

## How it works

| Store | How it claims | Window? |
|---|---|---|
| GOG | Calls `gog.com/giveaway/claim`, the same call vogler's tool uses | None |
| Steam | Finds 100%-off "free to keep" games and adds the free licence | None (a minimized page only if Steam refuses the background request) |
| Epic | Reads Epic's free-games list, opens checkout for each new $0 game and clicks *Place Order* | Hidden, muted background tab, then closed |
| Prime / Luna | Opens `luna.amazon.com/claims`, clicks *Get game* / *Claim* on new offers and saves any key | Hidden, muted background tab, then closed |

- It checks every 12 hours. Every 30 minutes it looks whether 12 hours have passed since the last check, so a check missed while your Mac was asleep or the browser was closed is caught up within half an hour.
- Epic and Luna have no claim API, so they need a real page. FreeClaim opens it in a background tab that never takes focus, so your Mac doesn't switch windows. Firefox hides that tab from the tab bar completely; it may show a one-time note that an extension is hiding tabs. Chrome and Brave show it briefly at the end of the tab bar.
- It uses the accounts you're already signed into in that browser. It never sees or stores your passwords.
- It **never solves captchas**. If Epic shows one, the game goes into the **Needs you** tab. Claim it yourself with the **Claim it** button; on the next run FreeClaim only *checks* the store page (it never opens checkout again for that game), and once the game is in your library it moves to **Claimed by you**. You can also press **I claimed it** to move it straight away.
- If a store gets stuck, FreeClaim gives up on that store after 6 minutes and moves on to the next one.
- It only clicks *Place Order* when the game is $0 in Epic's own data **and** the checkout total shows no money.
- Games already claimed or owned are remembered, so they aren't opened again.

### The popup

- **Auto-claim switch.** On means it keeps running by itself; the line under it says when the next check is.
- **Run now.** Checks everything immediately.
- **Needs you / Claimed / All tabs.** Sort any of them by newest, oldest, ending soon, store or name.

| Status | Meaning |
|---|---|
| Claimed | Added to your account by FreeClaim |
| Claimed by you | It needed you, you claimed it, and FreeClaim confirmed it's in your library |
| Already owned | It was already in your library |
| Needs you · captcha | The store asked for a human check. Press **Claim it**, then FreeClaim confirms it next run |
| Needs you · link account | Prime offer for another store (usually Epic) that needs the accounts linked on Luna |
| Needs you · failed | Something went wrong; it tries again next run |
| Offer ended | The free period ran out before it was claimed |

The toolbar icon shows an **orange number** when games need you, and a **green number** for new claims.

Click a code in the history to copy it. For GOG keys from Prime, redeem the code at gog.com/redeem.

---

## Editing the code

The source is in `src/`. After changing it, run:
```
node build.js
```
That rebuilds the `chrome/` and `firefox/` folders. Then click the reload icon on FreeClaim in your browser's extensions page.

**Show claim windows (debug)** in the popup opens the Epic and Luna pages in a visible window instead, so you can watch what they do.

## Notes

- Store websites change. If a store stops working, its line in the popup turns red with the reason.
- Automating claims may go against a store's terms of service. That's your call.
