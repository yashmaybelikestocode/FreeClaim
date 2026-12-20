const ext = globalThis.browser ?? globalThis.chrome;

const PLATFORMS = {
  epic: { name: 'Epic', login: 'https://store.epicgames.com/' },
  gog: { name: 'GOG', login: 'https://www.gog.com/' },
  steam: { name: 'Steam', login: 'https://store.steampowered.com/login/' },
  amazon: { name: 'Prime', login: 'https://luna.amazon.com/claims/home' },
};
const STATUS_LABEL = {
  claimed: 'Claimed', owned: 'Already owned', captcha: 'Needs you (captcha)', 'needs-linking': 'Link account',
  failed: 'Failed — will retry', 'region-locked': 'Not in your region', 'not-free': 'Skipped (not free)',
};
const HOSTS = ['https://*.epicgames.com/*', 'https://*.gog.com/*', 'https://store.steampowered.com/*', 'https://*.amazon.com/*'];

const $ = id => document.getElementById(id);
const ago = t => {
  if (!t) return 'never';
  const m = Math.round((Date.now() - t) / 60000);
  return m < 1 ? 'just now' : m < 60 ? `${m} min ago` : m < 1440 ? `${Math.round(m / 60)} h ago` : `${Math.round(m / 1440)} d ago`;
};
const el = (tag, props = {}, ...kids) => { const e = Object.assign(document.createElement(tag), props); e.append(...kids); return e; };

async function render() {
  const { settings = {}, status = {}, history = [], lastRun, running } = await ext.storage.local.get(['settings', 'status', 'history', 'lastRun', 'running']);
  const enabled = { epic: true, gog: true, steam: true, amazon: true, ...(settings.enabled || {}) };

  $('run').disabled = !!running;
  $('run').textContent = running ? 'Running…' : 'Run now';
  $('last').textContent = running ? 'Checking stores…' : `Last checked ${ago(lastRun)}`;
  $('showWindows').checked = !!settings.showWindows;

  $('platforms').replaceChildren(...Object.entries(PLATFORMS).map(([key, p]) => {
    const s = status[key];
    const box = el('input', { type: 'checkbox', checked: enabled[key] });
    box.onchange = () => save({ enabled: { ...enabled, [key]: box.checked } });
    const msg = el('span', { className: 'msg ' + (s?.state || '') });
    if (!enabled[key]) msg.textContent = 'Off';
    else if (s?.state === 'login') msg.append(el('a', { href: p.login, target: '_blank', textContent: s.msg }));
    else msg.textContent = s ? s.msg : 'Not checked yet';
    msg.title = msg.textContent;
    return el('div', { className: 'row' }, box, el('span', { className: 'name', textContent: p.name }), msg);
  }));

  const items = history.map(h => {
    const meta = el('div', { className: 'meta' },
      el('span', { className: 'tag', textContent: PLATFORMS[h.platform]?.name || h.platform }),
      el('span', { className: `tag st-${h.status}`, textContent: STATUS_LABEL[h.status] || h.status }),
      el('span', { textContent: new Date(h.time).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' }) }));
    if (h.store) meta.append(el('span', { textContent: '· ' + h.store }));
    if (h.code) {
      const c = el('span', { className: 'code', textContent: h.code, title: 'Click to copy' });
      c.onclick = () => navigator.clipboard.writeText(h.code).then(() => { c.textContent = 'Copied'; setTimeout(() => (c.textContent = h.code), 1200); });
      meta.append(c);
    }
    return el('li', {}, el('a', { href: h.url, target: '_blank', textContent: h.title }), meta);
  });
  $('history').replaceChildren(...(items.length ? items : [el('li', { className: 'empty', textContent: 'Nothing claimed yet.' })]));
  $('count').textContent = history.length ? `(${history.filter(h => h.status === 'claimed').length} claimed)` : '';
}

async function save(patch) {
  const { settings = {} } = await ext.storage.local.get('settings');
  await ext.storage.local.set({ settings: { ...settings, ...patch } });
}

$('run').onclick = () => ext.runtime.sendMessage({ type: 'run' });
$('showWindows').onchange = e => save({ showWindows: e.target.checked });

// Firefox may need you to allow site access once
ext.permissions.contains({ origins: HOSTS }).then(ok => { $('perm').hidden = ok; });
$('perm').onclick = () => ext.permissions.request({ origins: HOSTS }).then(ok => { $('perm').hidden = ok; });

ext.storage.onChanged.addListener(render);
ext.runtime.sendMessage({ type: 'seen' });
render();
