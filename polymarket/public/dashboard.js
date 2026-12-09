const $ = (id) => document.getElementById(id);
const REFRESH_MS = 10000;
let locked = false, minutes = 5, oneMin = false, cat = 'all', markets = [], loaded = false, lastOk = 0, dataVer = 0, shownVer = -1;

const money = (n) => n == null ? '—' : n >= 1e6 ? '$' + (n / 1e6).toFixed(2) + 'M' : n >= 1e3 ? '$' + (n / 1e3).toFixed(1) + 'K' : '$' + Math.round(n);
const clock = (s) => { s = Math.max(0, s); const h = Math.floor(s / 3600), m = Math.floor(s % 3600 / 60); return (h ? h + ':' + String(m).padStart(2, '0') : String(m).padStart(2, '0')) + ':' + String(s % 60).padStart(2, '0'); };
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const secsLeft = (m) => Math.floor((new Date(m.endDate) - Date.now()) / 1000);
const pct = (x) => (x * 100).toFixed(1) + '%';
// accent colour per asset (cosmetic only)
const COLORS = { BTC: '#f7931a', ETH: '#8a9bff', SOL: '#b46cff', XRP: '#3aa0ff', DOGE: '#e8c23a', BNB: '#f0b90b', HYPE: '#2dd4bf', ZEC: '#f5a623' };

const inr = (paise) => '₹' + (paise / 100).toLocaleString('en-IN', { maximumFractionDigits: 0 });
const usd = (v) => v == null ? '' : '≈ $' + v.toFixed(2);
async function showPaywall() {
  $('paywallWrap').hidden = false;
  let plan = null; try { plan = await (await fetch('/api/plan')).json(); } catch {}
  if (!plan) return;
  const f = inr(plan.firstDayPaise), w = inr(plan.weeklyPaise);
  ['pwFirst', 'pwFirst2'].forEach((i) => $(i).textContent = f); ['pwWeek', 'pwWeek2'].forEach((i) => $(i).textContent = w);
  $('pay').hidden = !plan.razorpay; $('pay').textContent = 'Pay ' + f + ' · UPI / card';
  $('payPaypal').hidden = !plan.paypal;
  if (plan.paypal && plan.paypalUsd) { $('payPaypal').textContent = 'Pay $' + plan.paypalUsd.firstDay.toFixed(2) + ' with PayPal'; $('ppNote').hidden = false; $('ppNote').textContent = `PayPal bills in US dollars: $${plan.paypalUsd.firstDay.toFixed(2)} for the first day, then $${plan.paypalUsd.weekly.toFixed(2)} a week.`; }
  if (plan.usd) { $('pwFirstUsd').textContent = usd(plan.usd.firstDay); $('pwWeekUsd').textContent = usd(plan.usd.weekly) + ' / week'; $('pwFine').insertAdjacentText('afterbegin', `Dollar amounts are estimates at today's rate (${plan.usd.asOf}). `); }
}
function ensureCheckoutJs() {
  return new Promise((ok, no) => {
    if (window.Razorpay) return ok();
    const s = document.createElement('script'); s.src = 'https://checkout.razorpay.com/v1/checkout.js'; s.onload = ok; s.onerror = () => no(new Error('Could not load the payment window. Check your connection and try again.')); document.head.appendChild(s);
  });
}
async function startPayment() {
  const err = (m) => { $('payErr').textContent = m; $('payErr').style.display = m ? 'block' : 'none'; };
  err(''); $('pay').disabled = true;
  try {
    const r = await fetch('/api/billing/checkout', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
    const c = await r.json(); if (!r.ok) throw new Error(c.error || 'Could not start payment.');
    await ensureCheckoutJs();
    const rz = new window.Razorpay({
      key: c.key, subscription_id: c.subscriptionId, name: 'Polipredict', description: 'First day, then weekly',
      prefill: { name: c.name, email: c.email }, theme: { color: '#d4f53c' },
      handler: async (resp) => {
        try {
          const v = await fetch('/api/billing/verify', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(resp) });
          if (!v.ok) throw new Error((await v.json()).error || 'Verification failed');
          location.reload();
        } catch (e) { err(e.message + ' — if you were charged, contact support and we will fix it.'); $('pay').disabled = false; }
      },
      modal: { ondismiss: () => { $('pay').disabled = false; } },
    });
    rz.on('payment.failed', (e) => { err((e.error && e.error.description) || 'Payment failed. Please try again.'); $('pay').disabled = false; });
    rz.open();
  } catch (e) { err(e.message); $('pay').disabled = false; }
}
function left(ms) {
  const m = Math.max(0, Math.floor(ms / 60000)), dd = Math.floor(m / 1440), h = Math.floor((m % 1440) / 60);
  return dd ? dd + 'd ' + h + 'h' : h ? h + 'h ' + (m % 60) + 'm' : (m % 60) + 'm';
}
let planB = null;
function showPlan(b) {
  if (!b || !b.configured) return;                      // billing off → everything is open, no plan card
  planB = b;
  const when = b.paidUntil ? new Date(b.paidUntil).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' }) : null;
  $('planCard').hidden = false; $('subscribe').hidden = true; $('cancel').hidden = true;
  if (b.state === 'owner' || b.free) { $('planTitle').textContent = 'Owner access'; $('planText').textContent = 'No payment needed'; return; }
  if (b.state === 'expired' || (!b.active && b.subscription)) {
    $('planTitle').textContent = 'Plan expired'; $('planText').textContent = 'Ended ' + when + '. AI predictions are locked'; $('subscribe').hidden = false; return;
  }
  if (!b.active) { $('planTitle').textContent = 'Free plan'; $('planText').textContent = 'AI predictions are locked'; $('subscribe').hidden = false; return; }
  const ending = b.state === 'ending';
  const ms = b.paidUntil - Date.now();
  $('planTitle').textContent = ending ? 'Plan ends in ' + left(ms) : 'Plan active';
  $('planText').textContent = ending ? 'Cancelled. Access until ' + when : (ms < 86400000 ? 'Renews or ends in ' + left(ms) + ' (' + when + ')' : 'Paid until ' + when);
  $('cancel').hidden = ending;
}
setInterval(() => { if (planB && planB.active && !planB.free && planB.paidUntil) { if (planB.paidUntil <= Date.now()) location.reload(); else showPlan(planB); } }, 30000);   // counts down, and locks the page the minute access ends
function applyLock(v) {
  locked = v; $('lockBanner').hidden = !v;
}
function closePaywall() { $('paywallWrap').hidden = true; $('pay').disabled = false; }
document.addEventListener('click', (e) => { if (e.target.closest('[data-subscribe]')) showPaywall(); });
$('pwBg').addEventListener('click', closePaywall); $('pwClose').addEventListener('click', closePaywall);
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closePaywall(); });
$('pay').addEventListener('click', startPayment);
async function startPaypal() {
  const err = (m) => { $('payErr').textContent = m; $('payErr').style.display = m ? 'block' : 'none'; };
  err(''); $('payPaypal').disabled = true;
  try {
    const r = await fetch('/api/billing/paypal/checkout', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
    const c = await r.json(); if (!r.ok) throw new Error(c.error || 'Could not start PayPal checkout.');
    location.href = c.approveUrl;                       // PayPal's own page; it sends the user back to /dashboard?paypal=return
  } catch (e) { err(e.message); $('payPaypal').disabled = false; }
}
$('payPaypal').addEventListener('click', startPaypal);
function notice(msg, bad) { const n = $('notice'); n.hidden = !msg; n.textContent = msg || ''; n.classList.toggle('bad', !!bad); }
async function handlePaypalReturn() {
  const q = new URLSearchParams(location.search).get('paypal');
  if (!q) return false;
  history.replaceState(null, '', '/dashboard');
  if (q === 'cancel') { notice('PayPal checkout was cancelled. You have not been charged.', true); return false; }
  notice('Confirming your PayPal payment…');
  for (let i = 0; i < 12; i++) {                         // PayPal activates a subscription a few seconds after approval
    try {
      const r = await fetch('/api/billing/paypal/confirm', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
      const j = await r.json();
      if (!r.ok) { notice(j.error || 'Could not confirm the payment.', true); return false; }
      if (j.granted) { location.reload(); return true; }
      if (!j.pending) { notice('PayPal has not confirmed a payment yet. If you were charged, contact support and we will fix it.', true); return false; }
    } catch { /* retry */ }
    await new Promise((ok) => setTimeout(ok, 2500));
  }
  notice('Still waiting for PayPal to confirm. Refresh in a minute — if you were charged, access appears automatically.', true);
  return false;
}
$('cancel').addEventListener('click', async () => {
  if (!confirm('Cancel your plan? You keep access until the end of the period you already paid for.')) return;
  const r = await fetch('/api/billing/cancel', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
  if (r.ok) { showPlan((await r.json()).billing); } else alert((await r.json()).error || 'Could not cancel.');
});

async function boot() {
  const r = await fetch('/api/me');
  if (!r.ok) return (location.href = '/login');
  const me = await r.json();
  $('who').textContent = me.name; $('av').textContent = (me.name || '?').trim().charAt(0).toUpperCase();
  showPlan(me.billing);
  applyLock(!!(me.billing && me.billing.configured && !me.billing.active));
  handlePaypalReturn();                                   // returning from PayPal: confirm in the background, reload when granted
  $('grid').innerHTML = '<div class="skel"></div>'.repeat(6);
  load(); loadScore(); setInterval(() => { if (!document.hidden) loadScore(); }, 30000);
  setInterval(() => { if (!document.hidden) load(); }, REFRESH_MS); setInterval(() => { if (!document.hidden) render(); }, 1000);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) load(); });   // no polling while the tab is hidden (saves bandwidth)
  $('grid').addEventListener('error', (e) => { if (e.target.tagName === 'IMG') e.target.replaceWith(Object.assign(document.createElement('div'), { className: 'ph', textContent: e.target.dataset.i || '' })); }, true);
}

async function load() {
  try {
    const r = await fetch('/api/expiring?minutes=' + minutes);
    if (r.status === 401) return (location.href = '/login');
    if (r.status === 402) return location.reload();   // plan ran out while the tab was open → paywall
    const j = await r.json();
    if (!r.ok) throw new Error(j.error);
    if (!!j.locked !== locked) applyLock(!!j.locked);   // plan started or ended while the tab was open
    markets = j.markets; loaded = true; lastOk = j.fetchedAt ? new Date(j.fetchedAt).getTime() : Date.now(); dataVer++;   // real age of the data, even if the server served its last good copy
  } catch (e) {
    if (!loaded) { $('grid').innerHTML = `<div class="errbox">${esc(e.message)}<br>Retrying automatically…</div>`; }
    return;
  }
  render();
}

function drawAcc() {
  if (!sc || !sc.backtest || !sc.backtest.models) return;
  const live = sc.live && sc.live.overall;
  if (live && live.n >= 20) { $('pAcc').textContent = pct(live.accuracy); $('pAccLbl').textContent = `Live accuracy (${live.n})`; }
  else { const served = Object.entries(sc.backtest.models).find(([k]) => k.includes('SERVED'))[1]; $('pAcc').textContent = pct(served.accuracy); $('pAccLbl').textContent = 'Backtest accuracy'; }
}

function render() {
  if (!loaded) return;
  const q = $('q').value.trim().toLowerCase(), sort = $('sort').value;
  $('pUpd').textContent = lastOk ? Math.max(0, Math.round((Date.now() - lastOk) / 1000)) + 's ago' : '–';
  // drop anything already expired (data is refreshed every 10s, countdown runs every 1s)
  const live = markets.filter((m) => secsLeft(m) > 0 && (!oneMin || secsLeft(m) <= 60));
  $('sCount').textContent = live.length;
  const isAi = (m) => m.prediction && m.prediction.covered;
  let list = live.filter((m) => (!q || m.question.toLowerCase().includes(q)) && (cat === 'all' || (cat === 'ai' ? isAi(m) : !isAi(m))));
  // markets the AI has a prediction for always come first; the chosen sort applies inside each group
  list.sort((a, b) => (isAi(b) ? 1 : 0) - (isAi(a) ? 1 : 0) || (sort === 'volume' ? (b.volume ?? -1) - (a.volume ?? -1) : sort === 'liquidity' ? (b.liquidity ?? -1) - (a.liquidity ?? -1) : new Date(a.endDate) - new Date(b.endDate)));

  if (!list.length) {
    $('grid').dataset.key = '';
    $('grid').innerHTML = `<div class="empty">${live.length ? 'No markets match your filters.' : `No markets expiring ${oneMin ? 'in the next minute' : 'in the next ' + minutes + ' minutes'}.<br>New ones appear automatically.`}</div>`;
    return;
  }
  const key = list.map((m) => m.id).join(',');
  if ($('grid').dataset.key === key) {          // same set → update in place so hover/scroll isn't disturbed
    list.forEach((m) => {
      const el = $('grid').querySelector(`[data-id="${CSS.escape(m.id)}"]`); if (!el) return;
      const s = secsLeft(m);
      el.querySelector('.timer').textContent = clock(s);
      el.classList.toggle('hot', s <= 60);
      if (shownVer !== dataVer) el.querySelector('.mk-body').innerHTML = body(m);
    });
    shownVer = dataVer; return;
  }
  $('grid').dataset.key = key; shownVer = dataVer;
  $('grid').innerHTML = list.map(card).join('');
}

function spark(p) {
  const a = p.spark; if (!a || a.length < 5 || !p.startRef) return '';
  const lo = Math.min(...a, p.startRef), hi = Math.max(...a, p.startRef), W = 300, H = 64, pad = 5;
  const x = (i) => (i / (a.length - 1) * W).toFixed(1), y = (v) => (H - pad - (v - lo) / ((hi - lo) || 1) * (H - 2 * pad)).toFixed(1);
  const pts = a.map((v, i) => `${x(i)},${y(v)}`).join(' ');
  const col = p.price >= p.startRef ? '#4ade80' : '#f87171';
  return `<svg class="spark" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" aria-hidden="true"><polygon points="0,${H} ${pts} ${W},${H}" fill="${col}" fill-opacity=".18"/><polyline points="${pts}" fill="none" stroke="${col}" stroke-width="1.6" vector-effect="non-scaling-stroke"/><line x1="0" x2="${W}" y1="${y(p.startRef)}" y2="${y(p.startRef)}" stroke="#fff" stroke-opacity=".4" stroke-dasharray="4 4" vector-effect="non-scaling-stroke"/></svg><div class="spark-note"><span>${esc(p.asset)} price, last ${a.length} min (Binance)</span><span>- - - price at window start</span></div>`;
}
function predBlock(m) {
  const p = m.prediction;
  if (p && p.locked) return `<div class="ai locked"><div class="lock-ico"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="5" y="11" width="14" height="9" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/></svg></div><b>AI prediction locked</b><small>Subscribe to see the pick, confidence and price chart</small><button class="btn" data-subscribe>Subscribe</button></div>`;
  if (p && p.covered) {
    const up = p.pick === 'Up';
    return `<div class="ai ${up ? 'up' : 'down'}">
      <div class="ai-row"><span class="ai-lbl">AI prediction</span><b class="ai-pick">${up ? '▲ Up' : '▼ Down'} ${pct(p.confidence)}</b>
        ${p.historicalAccuracy != null ? `<span class="conf" title="How often the model was right on past predictions this confident (unseen test data)">Backtest <b>${pct(p.historicalAccuracy)}</b></span>` : ''}</div>
      <div class="ai-bar"><i style="width:${p.pUp * 100}%"></i></div>
      <div class="ai-stats"><span>Up ${pct(p.pUp)}</span><span>Down ${pct(p.pDown)}</span><span>Move ${p.moveSoFarPct >= 0 ? '+' : ''}${p.moveSoFarPct.toFixed(3)}%</span></div>
    </div>${spark(p)}`;
  }
  const [o1 = 'Yes', o2 = 'No'] = m.outcomes;
  const ok = m.prices.length >= 2 && m.prices.slice(0, 2).every(Number.isFinite);
  return `<div class="ai"><div class="ai-row"><span class="ai-lbl">Polymarket odds</span>${ok ? `<span class="plain-odds" style="gap:18px"><span class="g">${esc(o1)} ${Math.round(m.prices[0] * 100)}¢</span><span class="r">${esc(o2)} ${Math.round(m.prices[1] * 100)}¢</span></span>` : '<span class="ai-lbl">Price unavailable</span>'}</div>
    ${ok ? `<div class="ai-bar" style="background:rgba(248,113,113,.7)"><i style="width:${m.prices[0] * 100}%"></i></div>` : ''}
    <div class="ai-note">${esc((p && p.reason) || 'No AI prediction for this market')}</div></div>`;
}
const ico = {
  vol: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 3l9 5-9 5-9-5zM3 13l9 5 9-5"/></svg>',
  liq: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 3s6 6.5 6 11a6 6 0 0 1-12 0c0-4.5 6-11 6-11z"/></svg>',
  bid: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M4 8h14l-3-3M20 16H6l3 3"/></svg>',
};
function body(m) {
  const bidAsk = m.bestBid != null && m.bestAsk != null ? `<span>${ico.bid}${Math.round(m.bestBid * 100)}¢ / ${Math.round(m.bestAsk * 100)}¢</span>` : '';
  return `${predBlock(m)}<div class="mk-foot"><span>${ico.vol}${m.volume == null ? 'No trades yet' : 'Vol ' + money(m.volume)}</span><span>${ico.liq}Liq ${money(m.liquidity)}</span>${bidAsk}<a href="${esc(m.url)}" target="_blank" rel="noopener noreferrer">Open</a></div>`;
}
function card(m) {
  const s = secsLeft(m);
  const [title, when] = m.question.split(/\s[-–]\s(.+)$/);
  const asset = m.prediction && m.prediction.asset;
  const ac = COLORS[asset] || '#d4f53c';
  const initial = esc((title || '?').trim().charAt(0).toUpperCase());
  const img = m.image ? `<img src="${esc(m.image)}" data-i="${initial}" alt="" loading="lazy">` : `<div class="ph">${initial}</div>`;
  return `<article class="mk${s <= 60 ? ' hot' : ''}" data-id="${esc(m.id)}" style="--ac:${ac}">
    <div class="mk-top">${img}<div class="mk-t"><h3>${esc(title)}</h3>${when ? `<span><i class="adot"></i>${esc(when)}</span>` : ''}</div><span class="timer">${clock(s)}</span></div>
    <div class="mk-body">${body(m)}</div>
  </article>`;
}

let sc = null, scOpen = false;
const pc = (x) => x == null ? '—' : (x * 100).toFixed(1) + '%';
async function loadScore() {
  if (locked) { try { const r = await fetch('/api/preview'); const j = await r.json(); if (j.stats) { $('pAcc').textContent = pct(j.stats.backtest); $('pAccLbl').textContent = 'Backtest accuracy'; } } catch {} return; }
  try { const r = await fetch('/api/scorecard'); if (r.ok) { sc = await r.json(); drawScore(); } } catch {}
}
function drawScore() {
  if (!sc || !sc.backtest || !sc.backtest.models) return;
  drawAcc();
  const b = sc.backtest, live = sc.live, real = b.real_polymarket, vm = b.vm || b.vs_market;
  const served = Object.entries(b.models).find(([k]) => k.includes('SERVED'))[1];
  $('score').hidden = false;
  $('scoreSub').textContent = 'Every figure below was measured on data the model never saw during training.';
  const kpi = (label, val, note) => `<div class="kpi"><span>${label}</span><b>${val}</b><small>${note}</small></div>`;
  $('scoreKpis').innerHTML =
    kpi('Backtest accuracy', pc(served.accuracy), `${served.n.toLocaleString()} unseen predictions, ${b.split.test[0].slice(0,10)} → ${b.split.test[1].slice(0,10)}`) +
    kpi('Real Polymarket results', real ? pc(real.overall_accuracy) : '—', real ? `graded on ${real.markets.toLocaleString()} resolved markets` : '') +
    kpi('Live track record', live.overall.n ? pc(live.overall.accuracy) : 'collecting…', live.overall.n ? `${live.overall.n} predictions on ${live.marketsGraded} markets since the server started` : 'needs a few finished markets') +
    kpi('Coin-flip baseline', '50%', 'what random guessing scores');
  const rows = [5, 4, 3, 2, 1].map((m) => {
    const t = b.by_minutes_left[m], r = real && real.by_minutes_left[m], l = live.byMinutesLeft[m], v = vm && vm.by_minutes_left[m];
    return `<tr><td>${m} min left</td><td>${pc(t.accuracy)}</td><td>${r ? pc(r.accuracy) : '—'}</td><td>${l && l.n ? pc(l.accuracy) + ' <small>(' + l.n + ')</small>' : '—'}</td>${vm ? `<td>${v ? pc(v.market_acc) : '—'}</td>` : ''}</tr>`;
  }).join('');
  const calib = b.by_confidence.map((c) => `<tr><td>${c.bucket}</td><td>${pc(c.avg_confidence)}</td><td>${pc(c.actual_accuracy)}</td><td>${c.n.toLocaleString()}</td></tr>`).join('');
  const mods = Object.entries(b.models).map(([k, v]) => `<tr><td>${esc(k)}</td><td>${pc(v.accuracy)}</td><td>${v.log_loss}</td><td>${v.auc}</td></tr>`).join('');
  const dis = vm && vm.disagreement;
  $('scoreBody').innerHTML = `
    <div class="score-cols">
      <div><h3>Accuracy by time left in the window</h3>
        <table><tr><th></th><th>Backtest</th><th>Real results</th><th>Live</th>${vm ? '<th>Polymarket odds*</th>' : ''}</tr>${rows}</table>
        ${vm ? `<p class="note">*Polymarket's own implied odds, graded on a sample of ${vm.n_markets.toLocaleString()} resolved markets at the same moments. Caution: Polymarket's price history is only sampled about once a minute and can lag, so this comparison flatters the model — it does not prove an edge over live traders.</p>` : ''}</div>
      <div><h3>Does 80% confidence mean 80% right?</h3>
        <table><tr><th>Stated</th><th>Avg claimed</th><th>Actually right</th><th>Count</th></tr>${calib}</table></div>
      <div><h3>Models compared (unseen test data)</h3>
        <table><tr><th>Model</th><th>Accuracy</th><th>Log-loss</th><th>AUC</th></tr>${mods}</table></div>
    </div>
    ${dis ? `<p class="note"><b>Model vs the market:</b> when the model and Polymarket's odds disagree by 10+ points (${dis.n.toLocaleString()} cases), the model was right ${pc(dis.model_right)} of the time and the market ${pc(dis.market_right)}.</p>` : ''}
    <p class="note"><b>Read this honestly:</b> right when a market opens (5 min left) accuracy is only ${pc(b.by_minutes_left[5].accuracy)}, barely better than a coin flip — nobody can predict a fresh 5-minute move. Accuracy climbs later in the window mostly because the price has already moved, which Polymarket's odds also reflect. The neural net and gradient boosting add almost nothing over a simple random-walk formula (${pc(b.models['Random-walk formula Φ(z)'].accuracy)}). Prices come from Binance; Polymarket resolves with Chainlink, so ~4% of outcomes can differ. Not financial advice.</p>`;
}
$('scoreToggle').addEventListener('click', () => { scOpen = !scOpen; $('scoreBody').hidden = !scOpen; $('scoreToggle').textContent = scOpen ? 'Hide details' : 'Show details'; });


const rerender = () => { $('grid').dataset.key = ''; render(); };
$('q').addEventListener('input', rerender);
$('sort').addEventListener('change', rerender);
$('cats').addEventListener('click', (e) => {
  const b = e.target.closest('.cat'); if (!b) return;
  document.querySelectorAll('.cat').forEach((c) => c.classList.toggle('on', c === b));
  cat = b.dataset.c; rerender();
});
$('chips').addEventListener('click', (e) => {
  const b = e.target.closest('.rg'); if (!b) return;
  document.querySelectorAll('.rg').forEach((c) => c.classList.toggle('on', c === b));
  const v = +b.dataset.m; oneMin = v === 1; minutes = Math.max(5, v);   // "1m" = the 5-minute data, filtered to the final minute
  loaded = false; $('grid').dataset.key = '';
  $('grid').innerHTML = '<div class="skel"></div>'.repeat(6);
  load();
});
$('refresh').addEventListener('click', () => { $('refresh').classList.remove('spin'); void $('refresh').offsetWidth; $('refresh').classList.add('spin'); load(); loadScore(); });
$('nav').addEventListener('click', (e) => {
  const b = e.target.closest('button[data-go]'); if (!b) return;
  if (b.dataset.go === 'score' && locked) return showPaywall();
  if (b.dataset.go === 'score') { if (!scOpen) $('scoreToggle').click(); $('score').scrollIntoView({ behavior: 'smooth', block: 'start' }); }
  else window.scrollTo({ top: 0, behavior: 'smooth' });
});
$('out').addEventListener('click', async () => { await fetch('/api/logout', { method: 'POST' }); location.href = '/'; });
// ---- copy deterrents ----
// A browser can always be photographed or scripted, so these do not make copying impossible. They stop casual select/copy/save/print,
// and the watermark ties any screenshot of the data back to the account it came from.
(function guard() {
  const okTarget = (t) => t && t.closest && t.closest('input,textarea,[data-allow-copy]');
  ['copy', 'cut', 'dragstart', 'selectstart', 'contextmenu'].forEach((ev) => document.addEventListener(ev, (e) => { if (!okTarget(e.target)) e.preventDefault(); }));
  document.addEventListener('keydown', (e) => {
    const k = (e.key || '').toLowerCase();
    if ((e.ctrlKey || e.metaKey) && ['s', 'p', 'u'].includes(k) && !okTarget(e.target)) e.preventDefault();
    if (e.key === 'F12' || ((e.ctrlKey || e.metaKey) && e.shiftKey && ['i', 'j', 'c'].includes(k))) e.preventDefault();
  });
  fetch('/api/me').then((r) => r.json()).then((me) => {
    const w = document.createElement('div'); w.className = 'wm'; w.setAttribute('aria-hidden', 'true');
    const tag = (me.email || '') + ' · ' + new Date().toISOString().slice(0, 10);
    w.style.backgroundImage = "url(\"data:image/svg+xml;utf8," + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="360" height="200"><text x="20" y="110" transform="rotate(-24 180 100)" font-family="sans-serif" font-size="13" fill="rgb(237,237,237)" fill-opacity="0.07">' + tag.replace(/[<>&"]/g, '') + '</text></svg>') + "\")";
    document.body.appendChild(w);
  }).catch(() => {});
})();
boot();
