// Everything on the landing page comes from /api/preview: real live Polymarket markets + the real measured backtest numbers.
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const clock = (s) => String(Math.floor(s / 60)).padStart(2, '0') + ':' + String(s % 60).padStart(2, '0');
const pc = (x) => (x * 100).toFixed(1) + '%';
let data = null;

function bars(el, byMinutes) {
  const order = ['5', '4', '3', '2', '1'];
  if (!byMinutes) { el.innerHTML = ''; return; }
  el.innerHTML = order.filter((k) => byMinutes[k] != null).map((k) => {
    const v = byMinutes[k];
    return `<div><em>${Math.round(v * 100)}%</em><i style="height:${Math.max(4, (v - 0.4) / 0.6 * 100)}%"></i>${k}m</div>`;
  }).join('');
}

function draw() {
  if (!data) return;
  const live = data.markets.filter((m) => new Date(m.endDate) > Date.now());
  const left = (m) => Math.max(0, Math.floor((new Date(m.endDate) - Date.now()) / 1000));
  $('pvCount').textContent = data.count;
  $('pvNext').textContent = live.length ? clock(Math.min(...live.map(left))) : '–';
  $('pvRows').innerHTML = live.length ? live.map((m) => {
    const up = Number.isFinite(m.prices?.[0]) ? Math.round(m.prices[0] * 100) + '¢' : '—';
    return `<div class="row"><span class="q">${esc(m.question)}</span><span class="o">${esc(m.outcomes?.[0] || 'Up')} ${up}</span><span class="timer">${clock(left(m))}</span></div>`;
  }).join('') : '<div class="row"><span class="q" style="color:var(--muted)">No markets closing right now — new ones appear automatically.</span></div>';
}

function drawStats() {
  const s = data && data.stats;
  if (!s) return;
  $('pvUpdated').textContent = 'Live · ' + new Date().toLocaleTimeString();
  $('pvAcc').textContent = pc(s.backtest);
  $('pvAccNote').textContent = `${s.backtestN.toLocaleString()} held-out predictions`;
  bars($('pvBars'), s.byMinutes);
  $('accA').textContent = pc(s.backtest);
  $('accB').textContent = s.real != null ? pc(s.real) : '–';
  bars($('accBars'), s.byMinutes);
}

async function load() {
  try {
    const r = await fetch('/api/preview');
    if (r.ok) { data = await r.json(); drawStats(); draw(); }
  } catch { /* keep showing the last data */ }
}
load(); setInterval(load, 15000); setInterval(draw, 1000);

// Pricing: real configured prices + a live USD estimate (you are charged in INR)
fetch('/api/plan').then((r) => r.json()).then((p) => {
  const inr = (x) => '₹' + (x / 100).toLocaleString('en-IN', { maximumFractionDigits: 0 });
  $('prFirst').textContent = $('prFirst2').textContent = inr(p.firstDayPaise); $('prWeek').textContent = inr(p.weeklyPaise);
  if (p.usd) {
    $('prFirstUsd').textContent = '≈ $' + p.usd.firstDay.toFixed(2); $('prWeekUsd').textContent = '≈ $' + p.usd.weekly.toFixed(2) + ' / week';
    $('prFine').textContent = `Charged in INR via Razorpay. Dollar amounts are estimates at today's rate (${p.usd.asOf}).`;
  }
}).catch(() => {});
