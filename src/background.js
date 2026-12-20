// FreeClaim — background worker.
// Claims free games from Epic, GOG, Steam and Amazon Luna (Prime) using the
// accounts you are already signed into in this browser, and keeps a history.

const ext = globalThis.browser ?? globalThis.chrome;

const ALARM = 'freeclaim-run';
const PERIOD_MIN = 12 * 60;           // check every 12 hours while the browser is open
const MIN_GAP_MS = 6 * 60 * 60 * 1000; // never auto-run more than once per 6 hours
const DEFAULT_SETTINGS = {
  enabled: { epic: true, gog: true, steam: true, amazon: true },
  showWindows: false, // debug: show the claim windows instead of minimizing them
};
// statuses that mean "done, don't try again"
const FINAL = new Set(['claimed', 'owned', 'region-locked', 'not-free']);

class LoginNeeded extends Error {}

// ---------- scheduling ----------
ext.runtime.onInstalled.addListener(() => schedule(1));
ext.runtime.onStartup.addListener(() => schedule(2)); // let the browser settle first
ext.alarms.onAlarm.addListener(a => { if (a.name === ALARM) runAll(false); });
function schedule(delayInMinutes) {
  ext.alarms.create(ALARM, { delayInMinutes, periodInMinutes: PERIOD_MIN });
}

// ---------- storage helpers ----------
const get = async (k, d) => (await ext.storage.local.get(k))[k] ?? d;
const set = obj => ext.storage.local.set(obj);
const settings = async () => {
  const s = await get('settings', {});
  return { ...DEFAULT_SETTINGS, ...s, enabled: { ...DEFAULT_SETTINGS.enabled, ...(s.enabled || {}) } };
};

async function isDone(platform, id) {
  const history = await get('history', []);
  const h = history.find(x => x.key === `${platform}:${id}`);
  return !!h && FINAL.has(h.status);
}

async function record(platform, id, data) {
  const history = await get('history', []);
  const key = `${platform}:${id}`;
  const i = history.findIndex(h => h.key === key);
  const entry = { key, platform, ...data, time: Date.now() };
  if (i >= 0) {
    if (history[i].status === 'claimed' || history[i].status === data.status) return;
    history[i] = { ...history[i], ...entry };
  } else {
    history.unshift(entry);
  }
  await set({ history: history.slice(0, 500) });
  if (data.status === 'claimed') {
    const unseen = (await get('unseen', 0)) + 1;
    await set({ unseen });
    ext.action.setBadgeBackgroundColor({ color: '#2ea44f' });
    ext.action.setBadgeText({ text: String(unseen) });
  }
}

// ---------- the run ----------
let running = false;
async function runAll(manual) {
  if (running) return;
  if (!manual && Date.now() - (await get('lastRun', 0)) < MIN_GAP_MS) return;
  running = true;
  await set({ running: true });
  const keepAlive = setInterval(() => ext.runtime.getPlatformInfo(), 20000); // keeps Chrome's worker awake
  const cfg = await settings();
  const status = await get('status', {});
  try {
    for (const [name, fn] of Object.entries(PLATFORMS)) {
      if (!cfg.enabled[name]) continue;
      try {
        status[name] = { state: 'ok', msg: await fn(cfg), at: Date.now() };
      } catch (e) {
        status[name] = { state: e instanceof LoginNeeded ? 'login' : 'error', msg: e.message || String(e), at: Date.now() };
      }
      await set({ status });
    }
  } finally {
    clearInterval(keepAlive);
    running = false;
    await set({ running: false, lastRun: Date.now() });
  }
}

ext.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (msg?.type === 'run') { runAll(true); sendResponse({ ok: true }); return; }
  if (msg?.type === 'seen') { set({ unseen: 0 }); ext.action.setBadgeText({ text: '' }); return; }
  if (msg?.type === 'hello' && sender.tab) { // content script asking "do you want me to do anything here?"
    sendResponse({ job: jobs.get(sender.tab.id) || null });
    return;
  }
  if (msg?.type === 'result' && sender.tab) {
    const w = waiters.get(sender.tab.id);
    if (w && w.jobId === msg.jobId) { waiters.delete(sender.tab.id); w.resolve(msg); }
  }
});

// ---------- hidden window helpers (Epic + Amazon need a real page) ----------
const jobs = new Map();    // tabId -> job for the content script
const waiters = new Map(); // tabId -> { jobId, resolve }

async function withHiddenTab(cfg, fn) {
  const win = await ext.windows.create({ url: 'about:blank', state: cfg.showWindows ? 'normal' : 'minimized' });
  const tabId = win.tabs[0].id;
  try { await ext.tabs.update(tabId, { muted: true }); } catch { /* not critical */ }
  try { return await fn(tabId); }
  finally { jobs.delete(tabId); ext.windows.remove(win.id).catch(() => {}); }
}

async function visit(tabId, url, job, timeoutMs = 60000) {
  job = { ...job, id: Math.random().toString(36).slice(2) };
  jobs.set(tabId, job);
  const result = new Promise(resolve => {
    const t = setTimeout(() => { waiters.delete(tabId); resolve({ status: 'timeout' }); }, timeoutMs);
    waiters.set(tabId, { jobId: job.id, resolve: r => { clearTimeout(t); resolve(r); } });
  });
  await ext.tabs.update(tabId, { url });
  const res = await result;
  jobs.delete(tabId);
  if (res.status === 'timeout') res.finalUrl = (await ext.tabs.get(tabId).catch(() => null))?.url || '';
  return res;
}

const country = () => (navigator.language.split('-')[1] || 'US').toUpperCase();
const summary = (claimed, checked, needsYou = 0) =>
  (claimed ? `${claimed} claimed` : checked ? `Nothing new (${checked} free right now)` : 'No free games right now') +
  (needsYou ? ` · ${needsYou} need you (see history)` : '');

// ---------- GOG ----------
async function gog() {
  const r = await fetch('https://www.gog.com/giveaway/claim', { credentials: 'include' });
  const text = (await r.text()).trim();
  let message = '';
  try { message = JSON.parse(text).message || ''; } catch { return 'No giveaway right now'; }
  if (/unauthorized/i.test(message)) throw new LoginNeeded('Sign in at gog.com once');
  const status = text === '{}' ? 'claimed' : /already claimed/i.test(message) ? 'owned' : null;
  if (!status) return message ? `GOG says: ${message}` : 'No giveaway right now';

  // find the giveaway's name for the history
  let title = 'GOG giveaway', url = 'https://www.gog.com/en/';
  try {
    const html = await (await fetch('https://www.gog.com/en/', { credentials: 'include' })).text();
    const header = html.match(/giveaway__content-header[^>]*>([\s\S]*?)<\//);
    const name = header && decode(strip(header[1])).match(/Claim (.*?) and don.t miss|Success! (.*?) was added/);
    if (name) title = name[1] || name[2];
    const link = html.match(/id="giveaway"[\s\S]*?href="([^"]+)"/);
    if (link) url = new URL(link[1], 'https://www.gog.com').href;
  } catch { /* title is just cosmetic */ }
  if (title === 'GOG giveaway') title += ` (${new Date().toLocaleDateString()})`;
  if (!(await isDone('gog', title))) await record('gog', title, { title, url, status });
  return status === 'claimed' ? `Claimed ${title}` : 'Nothing new (giveaway already in library)';
}

// ---------- Steam ----------
async function steam(cfg) {
  const loggedIn = await ext.cookies.get({ url: 'https://store.steampowered.com', name: 'steamLoginSecure' });
  if (!loggedIn) throw new LoginNeeded('Sign in at store.steampowered.com once');

  const search = await (await fetch('https://store.steampowered.com/search/results/?maxprice=free&specials=1&infinite=1&count=50&cc=' + country(), { credentials: 'include' })).json();
  const rows = (search.results_html || '').split('<a ').filter(s => s.includes('search_result_row'));
  const games = rows.map(row => ({
    appid: row.match(/data-ds-appid="(\d+)"/)?.[1],
    sub: row.match(/data-ds-packageid="(\d+)"/)?.[1],
    title: decode(row.match(/<span class="title">([^<]*)<\/span>/)?.[1] || ''),
    url: (row.match(/href="([^"]+)"/)?.[1] || '').split('?')[0],
    free: /-100%/.test(row), // only 100%-off "free to keep" promos
  })).filter(g => g.appid && !g.appid.includes(',') && g.free);

  const owned = new Set((await steamUserData()).rgOwnedApps || []);
  let claimed = 0, needsYou = 0;
  for (const g of games) {
    if (owned.has(+g.appid)) { if (!(await isDone('steam', g.appid))) await record('steam', g.appid, { title: g.title, url: g.url, status: 'owned' }); continue; }
    if (await isDone('steam', g.appid)) continue;
    const sub = g.sub || await steamFreeSub(g.appid);
    if (!sub) { await record('steam', g.appid, { title: g.title, url: g.url, status: 'failed', note: 'No free package found' }); needsYou++; continue; }

    await steamAddLicense(sub);
    let ok = (await steamUserData()).rgOwnedApps?.includes(+g.appid);
    if (!ok) { // fall back to doing it from a store page (some requests need the store's own origin)
      await withHiddenTab(cfg, tabId => visit(tabId, g.url, { platform: 'steam', sub }, 45000));
      ok = (await steamUserData()).rgOwnedApps?.includes(+g.appid);
    }
    await record('steam', g.appid, { title: g.title, url: g.url, status: ok ? 'claimed' : 'failed' });
    if (ok) claimed++; else needsYou++;
  }
  return summary(claimed, games.length, needsYou);
}

async function steamUserData() {
  return (await fetch('https://store.steampowered.com/dynamicstore/userdata/?t=' + Date.now(), { credentials: 'include' })).json();
}
async function steamFreeSub(appid) {
  const j = await (await fetch(`https://store.steampowered.com/api/appdetails?appids=${appid}&cc=${country()}`, { credentials: 'include' })).json();
  const subs = (j?.[appid]?.data?.package_groups || []).flatMap(g => g.subs || []);
  return subs.find(s => s.price_in_cents_with_discount === 0)?.packageid;
}
async function steamAddLicense(sub) {
  let sid = (await ext.cookies.get({ url: 'https://store.steampowered.com', name: 'sessionid' }))?.value;
  if (!sid) { await fetch('https://store.steampowered.com/', { credentials: 'include' }); sid = (await ext.cookies.get({ url: 'https://store.steampowered.com', name: 'sessionid' }))?.value; }
  await fetch(`https://store.steampowered.com/freelicense/addfreelicense/${sub}`, {
    method: 'POST', credentials: 'include',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: `ajax=true&sessionid=${encodeURIComponent(sid || '')}`,
  }).catch(() => {});
}

// ---------- Epic ----------
async function epic(cfg) {
  const cc = country();
  const j = await (await fetch(`https://store-site-backend-static-ipv4.ak.epicgames.com/freeGamesPromotions?locale=en-US&country=${cc}&allowCountries=${cc}`)).json();
  const now = Date.now();
  const free = (j?.data?.Catalog?.searchStore?.elements || []).filter(e =>
    e.price?.totalPrice?.discountPrice === 0 &&
    (e.promotions?.promotionalOffers || []).some(g => (g.promotionalOffers || []).some(o =>
      Date.parse(o.startDate) <= now && now < Date.parse(o.endDate) && o.discountSetting?.discountPercentage === 0)));

  const todo = [];
  for (const e of free) if (!(await isDone('epic', e.id))) todo.push(e);
  if (!todo.length) return summary(0, free.length);

  let claimed = 0, needsYou = 0;
  await withHiddenTab(cfg, async tabId => {
    for (const e of todo) {
      const slug = e.catalogNs?.mappings?.[0]?.pageSlug || e.productSlug || e.urlSlug;
      const url = `https://store.epicgames.com/en-US/p/${slug}`;
      const res = await visit(tabId, `https://store.epicgames.com/purchase?offers=1-${e.namespace}-${e.id}`, { platform: 'epic' }, 90000);
      if (res.status === 'timeout' && /\/id\/login/.test(res.finalUrl)) throw new LoginNeeded('Sign in at epicgames.com once');
      const status = res.status === 'timeout' ? 'failed' : res.status;
      await record('epic', e.id, { title: e.title, url, status, note: res.note });
      if (status === 'claimed') claimed++; else if (!FINAL.has(status)) needsYou++;
    }
  });
  return summary(claimed, free.length, needsYou);
}

// ---------- Amazon Luna (formerly Prime Gaming) ----------
async function amazon(cfg) {
  let claimed = 0, seen = 0, needsYou = 0;
  await withHiddenTab(cfg, async tabId => {
    const list = await visit(tabId, 'https://luna.amazon.com/claims/home', { platform: 'amazon', mode: 'list' }, 60000);
    if (list.status === 'login' || /signin|ap\/signin/.test(list.finalUrl || '')) throw new LoginNeeded('Sign in at luna.amazon.com once');
    if (list.status === 'not-prime') throw new Error('This Amazon account has no Prime membership');
    if (list.status === 'timeout') throw new Error("Luna claims page didn't load");
    const offers = list.offers || [];
    seen = offers.length;
    for (const o of offers) {
      if (await isDone('amazon', o.url)) continue;
      const res = await visit(tabId, o.url, { platform: 'amazon', mode: 'claim' }, 60000);
      if (res.status === 'login') throw new LoginNeeded('Sign in at luna.amazon.com once');
      if (res.status === 'skip') continue; // in-game loot, not a game
      if (!res.title || /difficulties/i.test(res.title)) res.title = o.title;
      const status = res.status === 'timeout' ? 'failed' : res.status;
      await record('amazon', o.url, { title: res.title || o.title, url: o.url, status, store: res.store, code: res.code });
      if (status === 'claimed') claimed++; else if (!FINAL.has(status)) needsYou++;
    }
  });
  return summary(claimed, seen, needsYou);
}

const PLATFORMS = { gog, steam, epic, amazon };

// ---------- tiny text helpers ----------
function strip(s) { return s.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim(); }
function decode(s) {
  return s.replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#0?39;|&apos;/g, "'")
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&#(\d+);/g, (_, n) => String.fromCharCode(+n)).trim();
}
