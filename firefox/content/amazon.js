// Runs on Amazon Luna's claims pages that FreeClaim opened.
(async () => {
  const job = await getJob();
  if (!job || job.platform !== 'amazon') return;
  if (job.mode === 'list') await listOffers(job);
  if (job.mode === 'claim') await claimOffer(job);
})();

const CLAIM_BTN = /^(claim|claim game|get game|complete claim|claim now)$/i;
const signedOut = () => !!findButton(/^sign in$/i);

async function listOffers(job) {
  // wait for the page to render (it's client-side)
  for (let i = 0; i < 30 && document.querySelectorAll('a[href*="amzn1.pg.item"]').length < 2; i++) await sleep(1000);
  await sleep(2000);
  if (signedOut()) return report(job, { status: 'login' });
  if (findButton(/^try prime$/i)) return report(job, { status: 'not-prime' });

  for (let i = 0; i < 6; i++) { window.scrollBy(0, 2000); await sleep(1200); } // load lazy cards

  const seen = new Set();
  const offers = [];
  for (const a of document.querySelectorAll('a[href*="amzn1.pg.item"]')) {
    const url = a.href.split('?')[0];
    if (seen.has(url)) continue;
    // the card around the link must still offer a claim (not "Claimed"/"Collected")
    const card = a.closest('[data-a-target*="card"], [class*="card"], li, article') || a.parentElement || a;
    const text = card.innerText || '';
    if (!/\bclaim\b/i.test(text) || /\b(claimed|collected)\b/i.test(text)) continue;
    seen.add(url);
    offers.push({ url, title: (a.getAttribute('aria-label') || text.split('\n').map(s => s.trim()).find(s => s && !/^(claim|free|prime|game)\b/i.test(s)) || url).trim() });
  }
  report(job, { status: 'ok', offers });
}

async function claimOffer(job) {
  let clicked = false, title = '', store = '';
  for (let i = 0; i < 45; i++) {
    await sleep(1000);
    const text = pageText();
    if (/technical difficulties|something went wrong/i.test(text)) continue; // transient Amazon error page
    title = document.querySelector('h1')?.innerText?.trim() || title;
    store = text.match(/\bon (GOG(?:\.com)?|Epic Games(?: Store)?|Legacy Games|Microsoft Store|Xbox|Amazon Games(?: App)?|Battle\.net|EA app|Ubisoft Connect)\b/i)?.[1] || store;

    if (signedOut()) return report(job, { status: 'login', title });
    if (!clicked && /no longer available|offer (has )?ended|this offer is over|offer expired/i.test(text)) return report(job, { status: 'expired', title, store });
    if (!clicked && /^\s*in-game (content|loot)\s*$/im.test(text)) return report(job, { status: 'skip' }); // loot, not a game
    if (findButton(/^link (game )?account$/i)) return report(job, { status: 'needs-linking', title, store });

    const code = document.querySelector('input[type="text"][readonly]')?.value
      || text.match(/your code:?\s*([A-Z0-9][A-Z0-9-]{7,})/i)?.[1] || '';
    const btn = findButton(CLAIM_BTN);

    if (clicked) {
      if (code || /successfully claimed|claim(ed)? successful|you.ve claimed|you have claimed|enjoy your game/i.test(text) ||
          (!btn && /\b(claimed|collected)\b/i.test(text))) {
        return report(job, { status: 'claimed', title, store, code });
      }
    } else if (btn) {
      btn.click();
      clicked = true;
    } else if (/\b(claimed|collected)\b/i.test(text)) {
      return report(job, { status: 'owned', title, store, code });
    }
  }
  report(job, { status: 'failed', title, store }); // couldn't confirm; it will be retried next run
}
