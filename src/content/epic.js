// Runs on Epic pages that FreeClaim opened: the checkout for a $0 game, or a
// store page when it only needs to check whether a game is in your library.
(async () => {
  const job = await getJob();
  if (!job || job.platform !== 'epic') return;
  if (job.mode === 'check') return checkOwned(job);
  return checkout(job);
})();

const captchaShown = text =>
  /complete a security check|verify you are (a )?human|one more step/i.test(text) ||
  !!document.querySelector('iframe[src*="hcaptcha"], iframe[src*="captcha"], iframe[src*="talon"], [id*="h_captcha"], [id*="talon_frame"]');

async function checkOwned(job) {
  const end = Date.now() + 40000;
  while (Date.now() < end) {
    const nav = document.querySelector('egs-navigation');
    if (nav && nav.getAttribute('isloggedin') === 'false') return report(job, { status: 'login' });
    if (captchaShown(pageText())) return report(job, { status: 'unknown' }); // can't tell right now; try next run
    findButton(/^continue$/i)?.click(); // mature-content / age prompt
    const btn = document.querySelector('button[data-testid="purchase-cta-button"]');
    const t = (btn?.innerText || '').trim().toLowerCase();
    if (/in library|owned/.test(t)) return report(job, { status: 'owned' });
    if (t && /get|free|buy|purchase|add|requires/.test(t)) return report(job, { status: 'not-owned' });
    await sleep(1500);
  }
}

async function checkout(job) {
  let placed = false;
  const end = Date.now() + 85000;
  while (Date.now() < end) {
    const text = pageText();
    if (/thanks for your order|thank you for (buying|your purchase)|order (is )?complete/i.test(text)) return report(job, { status: 'claimed' });
    if (/already own|you own this|already in your library/i.test(text)) return report(job, { status: 'owned' });
    if (/unavailable in your (region|country)/i.test(text)) return report(job, { status: 'region-locked' });
    if (captchaShown(text)) return report(job, { status: 'captcha', note: 'Epic asked for a captcha — claim this one by hand' });

    findButton(/^(i accept|i agree)$/i)?.click();            // EU-only confirmation
    findButton(/^continue$/i)?.click();                       // "device not supported" / mature content prompts
    findButton(/^yes,? buy now$/i)?.click();

    const place = findButton(/place order/i);
    if (place && !placed && !place.disabled && !place.querySelector('[class*="loading"]')) {
      // safety net: never click if the order total shows a non-zero amount
      const total = text.match(/total\s*[:\n]?\s*([^\n]+)/i)?.[1] || '';
      if (/[1-9]/.test(total.replace(/0[.,]00/g, ''))) return report(job, { status: 'not-free', note: `Total was ${total}` });
      place.click();
      placed = true;
    }
    await sleep(1500);
  }
  // no definitive answer: background treats this as a timeout
}
