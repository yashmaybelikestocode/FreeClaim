// Shared helpers for the content scripts. Scripts only act on tabs the
// extension opened itself for a claim; your normal browsing is never touched.
const fcExt = globalThis.browser ?? globalThis.chrome;
const sleep = ms => new Promise(r => setTimeout(r, ms));
const pageText = () => document.body?.innerText || '';
function findButton(re) {
  return [...document.querySelectorAll('button, a[role="button"], [role="button"], input[type="submit"]')]
    .find(b => re.test((b.innerText || b.value || b.getAttribute('aria-label') || '').trim()) && b.getClientRects().length > 0);
}
async function getJob() {
  try { return (await fcExt.runtime.sendMessage({ type: 'hello' }))?.job || null; } catch { return null; }
}
let fcReported = false;
function report(job, data) {
  if (fcReported) return;
  fcReported = true;
  fcExt.runtime.sendMessage({ type: 'result', jobId: job.id, ...data });
}
