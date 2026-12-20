// Runs on Epic's checkout page that FreeClaim opened for a $0 game.
(async () => {
  const job = await getJob();
  if (!job || job.platform !== 'epic') return;

  let placed = false;
  const end = Date.now() + 85000;
  while (Date.now() < end) {
    const text = pageText();
    if (/thanks for your order|thank you for (buying|your purchase)|order (is )?complete/i.test(text)) return report(job, { status: 'claimed' });
    if (/already own|you own this|already in your library/i.test(text)) return report(job, { status: 'owned' });
    if (/unavailable in your (region|country)/i.test(text)) return report(job, { status: 'region-locked' });
    if (/complete a security check|verify you are (a )?human/i.test(text) ||
        document.querySelector('iframe[src*="hcaptcha"], iframe[src*="captcha"], #h_captcha_challenge_checkout_free_prod')) {
      return report(job, { status: 'captcha', note: 'Epic asked for a captcha — claim this one by hand' });
    }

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
})();
