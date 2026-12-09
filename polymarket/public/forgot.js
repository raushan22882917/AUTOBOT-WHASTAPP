const f = document.getElementById('f'), err = document.getElementById('err'), ok = document.getElementById('ok'), btn = document.getElementById('go');
f.addEventListener('submit', async (e) => {
  e.preventDefault(); err.style.display = 'none'; ok.hidden = true;
  btn.disabled = true; const label = btn.textContent; btn.textContent = 'Please wait…';
  try {
    const r = await fetch('/api/password/forgot', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: document.getElementById('email').value }) });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(j.error || 'Something went wrong.');
    ok.textContent = 'If an account exists for that email, a reset link is on its way. It works for 30 minutes.'; ok.hidden = false;
    btn.textContent = 'Sent'; return;
  } catch (ex) { err.textContent = ex.message; err.style.display = 'block'; }
  btn.disabled = false; btn.textContent = label;
});
