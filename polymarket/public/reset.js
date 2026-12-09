const f = document.getElementById('f'), err = document.getElementById('err'), btn = document.getElementById('go');
const token = new URLSearchParams(location.search).get('token') || '';
history.replaceState(null, '', '/reset');                      // keep the one-time token out of history and the address bar
f.addEventListener('submit', async (e) => {
  e.preventDefault(); err.style.display = 'none';
  const pw = document.getElementById('password').value;
  const fail = (m) => { err.textContent = m; err.style.display = 'block'; };
  if (!token) return fail('This reset link is incomplete. Request a new one.');
  if (pw !== document.getElementById('password2').value) return fail('The two passwords do not match.');
  btn.disabled = true; const label = btn.textContent; btn.textContent = 'Please wait…';
  try {
    const r = await fetch('/api/password/reset', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ token, password: pw }) });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(j.error || 'Something went wrong.');
    location.href = '/login?reset=1'; return;
  } catch (ex) { fail(ex.message); }
  btn.disabled = false; btn.textContent = label;
});
