const ext = globalThis.browser ?? globalThis.chrome;

const PLATFORMS = {
  epic: { name: 'Epic', login: 'https://store.epicgames.com/' },
  gog: { name: 'GOG', login: 'https://www.gog.com/' },
  steam: { name: 'Steam', login: 'https://store.steampowered.com/login/' },
  amazon: { name: 'Prime', login: 'https://luna.amazon.com/claims/home' },
};
const STATUS_LABEL = {
  claimed: 'Claimed', 'claimed-by-you': 'Claimed by you', owned: 'Already owned',
  captcha: 'Needs you · captcha', 'needs-linking': 'Needs you · link account', failed: 'Needs you · failed',
  expired: 'Offer ended', 'region-locked': 'Not in your region', 'not-free': 'Skipped (not free)',
};
const HINT = {
  captcha: 'Claim it yourself on the store page. FreeClaim checks every 12 hours and turns this into "Claimed by you".',
  'needs-linking': 'Link this store to your Amazon account on Luna, then claim it. FreeClaim re-checks every 12 hours.',
  failed: 'FreeClaim will try again on the next run. You can also claim it yourself.',
};
const NEEDS = new Set(['captcha', 'needs-linking', 'failed']);
const CLAIMED = new Set(['claimed', 'claimed-by-you']);
const HOSTS = ['https://*.epicgames.com/*', 'https://*.gog.com/*', 'https://store.steampowered.com/*', 'https://*.amazon.com/*'];

let tab = null; // chosen tab, null = pick automatically

const $ = id => document.getElementById(id);
const ago = t => {
  if (!t) return 'never';
  const m = Math.round((Date.now() - t) / 60000);
  return m < 1 ? 'just now' : m < 60 ? `${m} min ago` : m < 1440 ? `${Math.round(m / 60)} h ago` : `${Math.round(m / 1440)} d ago`;
};
const until = t => {
  const m = Math.round((t - Date.now()) / 60000);
  return m <= 1 ? 'in a moment' : m < 60 ? `in ${m} min` : `in ${Math.round(m / 60)} h`;
};
const day = t => new Date(t).toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
const el = (tag, props = {}, ...kids) => { const e = Object.assign(document.createElement(tag), props); e.append(...kids); return e; };

async function render() {
  const { settings = {}, status = {}, history = [], lastRun, running } =
    await ext.storage.local.get(['settings', 'status', 'history', 'lastRun', 'running']);
  const enabled = { epic: true, gog: true, steam: true, amazon: true, ...(settings.enabled || {}) };
  const auto = settings.auto !== false;

  // header + auto switch
  $('run').disabled = !!running;
  $('run').textContent = running ? 'Running…' : 'Run now';
  $('last').textContent = running ? 'Checking stores…' : `Last checked ${ago(lastRun)}`;
  $('auto').checked = auto;
  $('autoRow').classList.toggle('off', !auto);
  const due = (lastRun || 0) + 12 * 3600e3;
  $('autoHint').textContent = !auto ? 'Off: it only runs when you press Run now'
    : running ? 'On · checking now' : due <= Date.now() ? 'On · next check within 30 minutes'
    : `On · next check ${until(due)} (every 12 hours, catches up after sleep)`;
  $('showWindows').checked = !!settings.showWindows;

  // stores
  $('platforms').replaceChildren(...Object.entries(PLATFORMS).map(([key, p]) => {
    const s = status[key];
    const box = el('input', { type: 'checkbox', checked: enabled[key], title: 'Include this store' });
    box.onchange = () => save({ enabled: { ...enabled, [key]: box.checked } });
    const msg = el('span', { className: 'msg ' + (s?.state || '') });
    if (!enabled[key]) msg.textContent = 'Off';
    else if (s?.state === 'login') msg.append(el('a', { href: p.login, target: '_blank', textContent: s.msg }));
    else msg.textContent = s ? s.msg : 'Not checked yet';
    msg.title = msg.textContent;
    return el('div', { className: 'row' }, box, el('span', { className: 'name', textContent: p.name }), msg);
  }));

  // tabs
  const needs = history.filter(h => NEEDS.has(h.status));
  const claimed = history.filter(h => CLAIMED.has(h.status));
  const current = tab || (needs.length ? 'needs' : 'claimed');
  $('nNeeds').textContent = needs.length ? `(${needs.length})` : '';
  $('nNeeds').className = needs.length ? 'has' : '';
  $('nClaimed').textContent = claimed.length ? `(${claimed.length})` : '';
  $('nAll').textContent = history.length ? `(${history.length})` : '';
  document.querySelectorAll('.tab').forEach(b => b.classList.toggle('active', b.dataset.tab === current));

  let list = current === 'needs' ? needs : current === 'claimed' ? claimed : history;
  list = sortList([...list], $('sort').value);

  const items = list.map(h => {
    const meta = el('div', { className: 'meta' },
      el('span', { className: 'tag', textContent: PLATFORMS[h.platform]?.name || h.platform }),
      el('span', { className: `tag st-${h.status}`, textContent: STATUS_LABEL[h.status] || h.status }),
      el('span', { textContent: day(h.time) }));
    if (h.endsAt && NEEDS.has(h.status)) meta.append(el('span', { textContent: Date.now() < h.endsAt ? `· free until ${day(h.endsAt)}` : '· offer ended' }));
    if (h.store) meta.append(el('span', { textContent: '· ' + h.store }));
    if (h.code) {
      const c = el('span', { className: 'code', textContent: h.code, title: 'Click to copy' });
      c.onclick = () => navigator.clipboard.writeText(h.code).then(() => { c.textContent = 'Copied'; setTimeout(() => (c.textContent = h.code), 1200); });
      meta.append(c);
    }
    const li = el('li', {}, el('a', { href: h.url, target: '_blank', textContent: h.title }), meta);
    if (NEEDS.has(h.status)) {
      li.append(el('div', { className: 'note', textContent: HINT[h.status] }));
      const open = el('button', { className: 'small', textContent: 'Claim it' });
      open.onclick = () => ext.tabs.create({ url: h.url });
      const done = el('button', { className: 'small secondary', textContent: 'I claimed it' });
      done.onclick = () => ext.runtime.sendMessage({ type: 'markClaimed', key: h.key });
      li.append(el('div', { className: 'actions' }, open, done));
    }
    return li;
  });
  const empty = current === 'needs' ? 'Nothing needs you. 🎉' : current === 'claimed' ? 'Nothing claimed yet.' : 'No history yet.';
  $('history').replaceChildren(...(items.length ? items : [el('li', { className: 'empty', textContent: empty })]));
}

function sortList(list, by) {
  const cmp = {
    new: (a, b) => b.time - a.time,
    old: (a, b) => a.time - b.time,
    ending: (a, b) => (a.endsAt || Infinity) - (b.endsAt || Infinity) || b.time - a.time,
    platform: (a, b) => a.platform.localeCompare(b.platform) || b.time - a.time,
    name: (a, b) => (a.title || '').localeCompare(b.title || ''),
  }[by] || ((a, b) => b.time - a.time);
  return list.sort(cmp);
}

async function save(patch) {
  const { settings = {} } = await ext.storage.local.get('settings');
  await ext.storage.local.set({ settings: { ...settings, ...patch } });
}

$('run').onclick = () => ext.runtime.sendMessage({ type: 'run' });
$('auto').onchange = e => ext.runtime.sendMessage({ type: 'setAuto', on: e.target.checked });
$('showWindows').onchange = e => save({ showWindows: e.target.checked });
document.querySelectorAll('.tab').forEach(b => { b.onclick = () => { tab = b.dataset.tab; render(); }; });
$('sort').onchange = () => { try { localStorage.setItem('fc-sort', $('sort').value); } catch {} render(); };
try { $('sort').value = localStorage.getItem('fc-sort') || 'new'; } catch {}

// Firefox may need you to allow site access once
ext.permissions.contains({ origins: HOSTS }).then(ok => { $('perm').hidden = ok; });
$('perm').onclick = () => ext.permissions.request({ origins: HOSTS }).then(ok => { $('perm').hidden = ok; });

ext.storage.onChanged.addListener(render);
ext.runtime.sendMessage({ type: 'seen' });
render();
