// FreeClaim — background worker.
// Claims free games from Epic, GOG, Steam and Amazon Luna (Prime) using the
// accounts you are already signed into in this browser, and keeps a history.

const ext = globalThis.browser ?? globalThis.chrome;

const ALARM = 'freeclaim-run';
const TICK_MIN = 30;                         // look every 30 minutes whether a check is due
const DUE_MS = 12 * 60 * 60 * 1000;          // a check is due 12 hours after the last one
// (a 30-minute tick instead of one 12-hour timer means a check missed while the Mac
//  was asleep or the browser was closed is caught up within half an hour)
const PLATFORM_TIMEOUT_MS = 6 * 60 * 1000;   // one store can never block the others for long
const DEFAULT_SETTINGS = {
  auto: true,                                 // the one switch: keep claiming by itself
  enabled: { epic: true, gog: true, steam: true, amazon: true },
  showWindows: false,                         // debug: show the claim windows instead of minimizing them
};
// statuses that need you; they are re-checked on every run
const ATTENTION = new Set(['captcha', 'needs-linking', 'failed']);
// statuses that are finished; never touched again
const DONE = new Set(['claimed', 'claimed-by-you', 'owned', 'region-locked', 'not-free', 'expired']);

class LoginNeeded extends Error {}

// ---------- scheduling ----------
// A fresh start of this script means no run can be in progress (a run is lost if the
// browser unloads the script mid-way), so clear any stale "running" flag.
ext.storage.local.set({ running: false });

ext.runtime.onInstalled.addListener(() => applyAuto(true));
ext.runtime.onStartup.addListener(() => applyAuto(false));
ext.alarms.onAlarm.addListener(a => { if (a.name === ALARM) runAll(false); });

async function applyAuto(runSoon) {
  const cfg = await settings();
  await ext.alarms.clear(ALARM);
  if (!cfg.auto) return;
  ext.alarms.create(ALARM, { delayInMinutes: runSoon ? 0.5 : 1, periodInMinutes: TICK_MIN });
}

// ---------- storage helpers ----------
const get = async (k, d) => (await ext.storage.local.get(k))[k] ?? d;
const set = obj => ext.storage.local.set(obj);
async function settings() {
  const s = await get('settings', {});
  return { ...DEFAULT_SETTINGS, ...s, enabled: { ...DEFAULT_SETTINGS.enabled, ...(s.enabled || {}) } };
}
async function entry(platform, id) {
  return (await get('history', [])).find(h => h.key === `${platform}:${id}`);
}
async function isDone(platform, id) {
  const h = await entry(platform, id);
  return !!h && DONE.has(h.status);
}

// Save what happened to a game. A game that needed you and is now in your library
// becomes "claimed-by-you"; finished games are never changed again.
async function record(platform, id, data) {
  const history = await get('history', []);
  const key = `${platform}:${id}`;
  const i = history.findIndex(h => h.key === key);
  const prev = i >= 0 ? history[i] : null;
  if (prev && DONE.has(prev.status)) return;

  let status = data.status;
  if (prev && ATTENTION.has(prev.status) && status === 'owned') status = 'claimed-by-you';
  const now = Date.now();
  const changed = !prev || prev.status !== status;
  const e = { ...(prev || {}), ...data, key, platform, status, checked: now, time: changed ? now : prev.time };
  for (const k of Object.keys(e)) if (e[k] === undefined) delete e[k];
  if (i >= 0) history[i] = e; else history.unshift(e);
  await set({ history: history.slice(0, 500) });
  if (status === 'claimed' && changed) await set({ unseen: (await get('unseen', 0)) + 1 });
  await refreshBadge();
}

// Badge: orange number = games that need you; otherwise green number = new claims.
async function refreshBadge() {
  const history = await get('history', []);
  const needs = history.filter(h => ATTENTION.has(h.status)).length;
  const unseen = await get('unseen', 0);
  if (needs) {
    ext.action.setBadgeBackgroundColor({ color: '#d97706' });
    ext.action.setBadgeText({ text: String(needs) });
  } else if (unseen) {
    ext.action.setBadgeBackgroundColor({ color: '#2ea44f' });
    ext.action.setBadgeText({ text: String(unseen) });
  } else {
    ext.action.setBadgeText({ text: '' });
  }
}

// ---------- the run ----------
let running = false;
async function runAll(manual) {
  if (running) return;
  if (!manual) {
    const cfg = await settings();
    if (!cfg.auto) return;
    if (Date.now() - (await get('lastRun', 0)) < DUE_MS) return;
  }
  running = true;
  await set({ running: true, runningSince: Date.now() });
  const keepAlive = setInterval(() => ext.runtime.getPlatformInfo(), 20000); // keeps the worker awake
  const cfg = await settings();
  const status = await get('status', {});
  try {
    for (const [name, fn] of Object.entries(PLATFORMS)) {
      if (!cfg.enabled[name]) continue;
      status[name] = { state: 'ok', msg: 'Checking…', at: Date.now() };
      await set({ status });
      try {
        status[name] = { state: 'ok', msg: await withTimeout(fn(cfg), PLATFORM_TIMEOUT_MS), at: Date.now() };
      } catch (e) {
        status[name] = { state: e instanceof LoginNeeded ? 'login' : 'error', msg: e.message || String(e), at: Date.now() };
      }
      await set({ status });
    }
  } finally {
    clearInterval(keepAlive);
    for (const w of openWindows) ext.windows.remove(w).catch(() => {});
    for (const t of openTabs) ext.tabs.remove(t).catch(() => {});
    openWindows.clear();
    openTabs.clear();
    running = false;
    await set({ running: false, lastRun: Date.now() });
  }
}
function withTimeout(p, ms) {
  return Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error('Took too long, will try again next run')), ms))]);
}

ext.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (msg?.type === 'run') { runAll(true); sendResponse({ ok: true }); return; }
  if (msg?.type === 'setAuto') {
    settings().then(s => set({ settings: { ...s, auto: !!msg.on } })).then(() => applyAuto(false))
      .then(() => { if (msg.on) runAll(true); });
    sendResponse({ ok: true });
    return;
  }
  if (msg?.type === 'markClaimed') {
    get('history', []).then(async history => {
      const h = history.find(x => x.key === msg.key);
      if (h && ATTENTION.has(h.status)) { h.status = 'claimed-by-you'; h.time = Date.now(); await set({ history }); await refreshBadge(); }
    });
    sendResponse({ ok: true });
    return;
  }
  if (msg?.type === 'seen') { set({ unseen: 0 }).then(refreshBadge); return; }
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
const openWindows = new Set();
const openTabs = new Set();

// Opens a work tab that you never see and that never takes focus:
// a background tab in a window you already have open, hidden from the tab bar
// where the browser allows it (Firefox). Only if no browser window is open does
// it fall back to a minimized window.
async function withHiddenTab(cfg, fn) {
  let tabId, winId = null;
  const win = cfg.showWindows ? null : await ext.windows.getLastFocused({ windowTypes: ['normal'] }).catch(() => null);
  if (win && win.id !== undefined) {
    const tab = await ext.tabs.create({ windowId: win.id, url: 'about:blank', active: false });
    tabId = tab.id;
    openTabs.add(tabId);
    try { if (ext.tabs.hide) await ext.tabs.hide(tabId); } catch { /* hiding is a Firefox extra */ }
  } else {
    const w = await ext.windows.create({ url: 'about:blank', state: cfg.showWindows ? 'normal' : 'minimized' });
    winId = w.id;
    tabId = w.tabs[0].id;
    openWindows.add(winId);
  }
  try { await ext.tabs.update(tabId, { muted: true }); } catch { /* not critical */ }
  try { return await fn(tabId); }
  finally {
    jobs.delete(tabId);
    if (winId !== null) { openWindows.delete(winId); ext.windows.remove(winId).catch(() => {}); }
    else { openTabs.delete(tabId); ext.tabs.remove(tabId).catch(() => {}); }
  }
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
function summary(claimed, checked, needsYou = 0, byYou = 0) {
  let s = claimed ? `${claimed} claimed` : checked ? `Nothing new (${checked} free right now)` : 'No free games right now';
  if (byYou) s += ` · ${byYou} confirmed claimed by you`;
  if (needsYou) s += ` · ${needsYou} need you`;
  return s;
}
const attentionOf = async platform => (await get('history', [])).filter(h => h.platform === platform && ATTENTION.has(h.status));

// ---------- GOG ----------
async function gog() {
  const r = await fetch('https://www.gog.com/giveaway/claim', { credentials: 'include' });
  const text = (await r.text()).trim();
  let message = '';
  try { message = JSON.parse(text).message || ''; } catch { return 'No giveaway right now'; }
  if (/unauthorized/i.test(message)) throw new LoginNeeded('Sign in at gog.com once');
  const status = text === '{}' ? 'claimed' : /already claimed/i.test(message) ? 'owned' : null;
  if (!status) return message ? `GOG says: ${message}` : 'No giveaway right now';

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
  let claimed = 0, needsYou = 0, byYou = 0;

  // games that needed you: in your library now? still free?
  for (const h of await attentionOf('steam')) {
    const appid = h.key.split(':')[1];
    if (owned.has(+appid)) { await record('steam', appid, { status: 'owned' }); byYou++; }
    else if (!games.some(g => g.appid === appid)) await record('steam', appid, { status: 'expired' });
  }

  for (const g of games) {
    if (owned.has(+g.appid)) { await record('steam', g.appid, { title: g.title, url: g.url, status: 'owned' }); continue; }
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
  return summary(claimed, games.length, needsYou, byYou);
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
  const free = [];
  for (const e of j?.data?.Catalog?.searchStore?.elements || []) {
    if (e.price?.totalPrice?.discountPrice !== 0) continue;
    const offer = (e.promotions?.promotionalOffers || []).flatMap(g => g.promotionalOffers || [])
      .find(o => Date.parse(o.startDate) <= now && now < Date.parse(o.endDate) && o.discountSetting?.discountPercentage === 0);
    if (!offer) continue;
    const slug = e.catalogNs?.mappings?.[0]?.pageSlug || e.productSlug || e.urlSlug;
    free.push({ id: e.id, ns: e.namespace, title: e.title, url: `https://store.epicgames.com/en-US/p/${slug}`, endsAt: Date.parse(offer.endDate) });
  }

  const attention = await attentionOf('epic');
  const todo = [];
  for (const g of free) if (!(await entry('epic', g.id))) todo.push(g); // brand-new free games
  if (!todo.length && !attention.length) return summary(0, free.length);

  let claimed = 0, needsYou = 0, byYou = 0;
  await withHiddenTab(cfg, async tabId => {
    // 1. games that needed you: just look at the store page; never re-trigger a captcha
    for (const h of attention) {
      const id = h.key.split(':')[1];
      const res = await visit(tabId, h.url, { platform: 'epic', mode: 'check' }, 45000);
      if (res.status === 'login') throw new LoginNeeded('Sign in at epicgames.com once');
      if (res.status === 'owned') { await record('epic', id, { status: 'owned' }); byYou++; continue; }
      const stillFree = free.find(g => g.id === id);
      if (!stillFree && h.endsAt && Date.now() > h.endsAt) { await record('epic', id, { status: 'expired' }); continue; }
      if (h.status === 'failed' && stillFree) todo.push(stillFree); // a plain failure is worth another try
      else needsYou++;
    }
    // 2. claim new (and retryable) free games
    for (const g of todo) {
      const res = await visit(tabId, `https://store.epicgames.com/purchase?offers=1-${g.ns}-${g.id}`, { platform: 'epic' }, 90000);
      if (res.status === 'timeout' && /\/id\/login/.test(res.finalUrl)) throw new LoginNeeded('Sign in at epicgames.com once');
      const status = res.status === 'timeout' ? 'failed' : res.status;
      await record('epic', g.id, { title: g.title, url: g.url, endsAt: g.endsAt, status, note: res.note });
      if (status === 'claimed') claimed++; else if (ATTENTION.has(status)) needsYou++;
    }
  });
  return summary(claimed, free.length, needsYou, byYou);
}

// ---------- Amazon Luna (formerly Prime Gaming) ----------
async function amazon(cfg) {
  let claimed = 0, seen = 0, needsYou = 0, byYou = 0;
  await withHiddenTab(cfg, async tabId => {
    const list = await visit(tabId, 'https://luna.amazon.com/claims/home', { platform: 'amazon', mode: 'list' }, 60000);
    if (list.status === 'login' || /signin|ap\/signin/.test(list.finalUrl || '')) throw new LoginNeeded('Sign in at luna.amazon.com once');
    if (list.status === 'not-prime') throw new Error('This Amazon account has no Prime membership');
    if (list.status === 'timeout') throw new Error("Luna claims page didn't load");
    const offers = list.offers || [];
    seen = offers.length;

    // new offers, plus every offer that still needs you (to see if you've claimed it)
    const targets = [];
    for (const o of offers) if (!(await isDone('amazon', o.url))) targets.push(o);
    for (const h of await attentionOf('amazon')) if (!targets.some(t => t.url === h.url)) targets.push({ url: h.url, title: h.title });

    for (const o of targets) {
      const before = await entry('amazon', o.url);
      const res = await visit(tabId, o.url, { platform: 'amazon', mode: 'claim' }, 60000);
      if (res.status === 'login') throw new LoginNeeded('Sign in at luna.amazon.com once');
      if (res.status === 'skip') continue; // in-game loot, not a game
      if (!res.title || /difficulties/i.test(res.title)) res.title = o.title;
      const status = res.status === 'timeout' ? 'failed' : res.status;
      await record('amazon', o.url, { title: res.title, url: o.url, status, store: res.store, code: res.code });
      if (status === 'claimed') claimed++;
      else if (status === 'owned' && before && ATTENTION.has(before.status)) byYou++;
      else if (ATTENTION.has(status)) needsYou++;
    }
  });
  return summary(claimed, seen, needsYou, byYou);
}

const PLATFORMS = { gog, steam, epic, amazon };

// ---------- tiny text helpers ----------
function strip(s) { return s.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim(); }
function decode(s) {
  return s.replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#0?39;|&apos;/g, "'")
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&#(\d+);/g, (_, n) => String.fromCharCode(+n)).trim();
}
