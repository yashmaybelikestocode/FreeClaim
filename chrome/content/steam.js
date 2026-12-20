// Fallback for Steam: adds a free licence from the store page itself when the
// background request was refused. Only runs on tabs FreeClaim opened.
(async () => {
  const job = await getJob();
  if (!job || job.platform !== 'steam') return;
  const sid = document.cookie.match(/(?:^|;\s*)sessionid=([^;]+)/)?.[1] || '';
  const body = `ajax=true&sessionid=${encodeURIComponent(decodeURIComponent(sid))}`;
  try {
    await fetch(`/freelicense/addfreelicense/${job.sub}`, { method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body });
  } catch { /* checked by background */ }
  report(job, { status: 'done' });
})();
