function authForm(endpoint, fields) {
  const form = document.getElementById('f'), err = document.getElementById('err'), btn = document.getElementById('go');
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    err.style.display = 'none';
    const body = Object.fromEntries(fields.map((id) => [id, document.getElementById(id).value]));
    const label = btn.textContent;
    btn.disabled = true; btn.textContent = 'Please wait…';
    try {
      const r = await fetch(endpoint, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(j.error || 'Something went wrong.');
      location.href = '/dashboard';
    } catch (ex) {
      err.textContent = ex.message; err.style.display = 'block';
      btn.disabled = false; btn.textContent = label;
    }
  });
}

const me = document.currentScript;
authForm(me.dataset.endpoint, me.dataset.fields.split(','));
