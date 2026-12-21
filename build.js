// Builds ./chrome (Chrome, Brave, Edge, Arc, Opera) and ./firefox from src/.
// Usage: node build.js
const fs = require('fs');
const path = require('path');

const hosts = [
  'https://*.epicgames.com/*',
  'https://*.gog.com/*',
  'https://store.steampowered.com/*',
  'https://*.amazon.com/*',
];

const base = {
  manifest_version: 3,
  name: 'FreeClaim',
  version: '1.2.0',
  description: 'Quietly claims free games from Epic, GOG, Steam and Prime (Amazon Luna) and keeps a history.',
  permissions: ['storage', 'alarms', 'cookies'],
  host_permissions: hosts,
  action: { default_popup: 'popup/popup.html', default_title: 'FreeClaim', default_icon: { 16: 'icons/16.png', 32: 'icons/32.png' } },
  icons: { 16: 'icons/16.png', 32: 'icons/32.png', 48: 'icons/48.png', 128: 'icons/128.png' },
  content_scripts: [
    { matches: ['https://store.epicgames.com/purchase*', 'https://www.epicgames.com/store/purchase*'], js: ['content/common.js', 'content/epic.js'], all_frames: true, run_at: 'document_idle' },
    { matches: ['https://store.epicgames.com/*/p/*'], js: ['content/common.js', 'content/epic.js'], run_at: 'document_idle' },
    { matches: ['https://luna.amazon.com/*', 'https://gaming.amazon.com/*'], js: ['content/common.js', 'content/amazon.js'], run_at: 'document_idle' },
    { matches: ['https://store.steampowered.com/app/*'], js: ['content/common.js', 'content/steam.js'], run_at: 'document_idle' },
  ],
};

const targets = {
  chrome: { ...base, background: { service_worker: 'background.js' } },
  firefox: {
    ...base,
    background: { scripts: ['background.js'] },
    permissions: [...base.permissions, 'tabHide'], // lets Firefox hide the work tab from the tab bar
    browser_specific_settings: { gecko: { id: 'freeclaim@yash.local', strict_min_version: '142.0', data_collection_permissions: { required: ['none'] } } },
  },
};

const copy = (src, dst) => {
  fs.mkdirSync(dst, { recursive: true });
  for (const f of fs.readdirSync(src)) {
    const s = path.join(src, f), d = path.join(dst, f);
    fs.statSync(s).isDirectory() ? copy(s, d) : fs.copyFileSync(s, d);
  }
};

for (const [name, manifest] of Object.entries(targets)) {
  const out = path.join(__dirname, name);
  fs.rmSync(out, { recursive: true, force: true });
  copy(path.join(__dirname, 'src'), out);
  fs.writeFileSync(path.join(out, 'manifest.json'), JSON.stringify(manifest, null, 2));
  console.log('built', out);
}
