'use strict';
const API = 'https://datadock-host.site';
const $ = id => document.getElementById(id);
const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, m => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[m]));

function fmtBytes(b){ if(!b) return '—'; const u=['B','KB','MB','GB','TB']; let i=0,n=b; while(n>=1024&&i<4){n/=1024;i++} return n.toFixed(i?1:0)+' '+u[i]; }
function fmtSpeed(bps){ if(!bps||bps<1) return ''; return fmtBytes(bps)+'/s'; }
function ext(name){ const e=(name||'').split('.').pop(); return (e&&e.length<=5?e:'FILE').toUpperCase(); }

$('open-site').addEventListener('click', e => { e.preventDefault(); chrome.tabs.create({ url: API + '/browse' }); });

// ── Kill switch: respect the server status cached by the background worker ──────
async function applyStatus() {
  chrome.runtime.sendMessage('dd-refresh');               // ask for a fresh pull
  const { status } = await chrome.storage.local.get('status');
  const enabled = status ? status.enabled : true;         // optimistic until first check
  $('ver').textContent = 'v' + (status && status.version ? status.version : '1.0.0');
  if (enabled) { $('disabled').hidden = true; $('main').hidden = false; return true; }
  $('disabled').hidden = false;
  $('main').hidden = true;
  $('disabled-msg').textContent = (status && status.message) || 'This extension is temporarily disabled.';
  return false;
}

// ── Search ──────────────────────────────────────────────────────────────────
let searchTimer = null, lastQ = '';
$('q').addEventListener('input', () => {
  clearTimeout(searchTimer);
  searchTimer = setTimeout(runSearch, 220);
});
async function runSearch() {
  const q = $('q').value.trim();
  if (q === lastQ) return; lastQ = q;
  const el = $('results');
  if (!q) { el.innerHTML = '<p class="hint">Type to search DataDock.</p>'; return; }
  el.innerHTML = '<p class="hint sm">Searching…</p>';
  try {
    const r = await fetch(`${API}/api/public/files?search=${encodeURIComponent(q)}&page_size=25`, { cache: 'no-store' });
    const d = await r.json();
    const files = d.files || [];
    if (!files.length) { el.innerHTML = '<p class="hint sm">No files found.</p>'; return; }
    el.innerHTML = files.map(f => `
      <div class="row" data-sid="${esc(f.share_id)}">
        <span class="ic">${esc(ext(f.filename))}</span>
        <span class="nm"><b title="${esc(f.filename)}">${esc(f.filename)}</b><small>${f.file_size ? esc(fmtBytes(f.file_size)) : '—'}</small></span>
        <span class="go">↗</span>
      </div>`).join('');
    // Open the normal download page (keeps the site's ad / pop-up flow intact).
    el.querySelectorAll('.row').forEach(row => row.addEventListener('click', () => {
      chrome.tabs.create({ url: `${API}/f/${row.dataset.sid}` });
    }));
  } catch (_) {
    el.innerHTML = '<p class="hint sm">Could not reach DataDock.</p>';
  }
}

// ── Active downloads: live speed + pause/resume ────────────────────────────────
const _prev = new Map(); // id -> {bytes, ts}
function isDD(it){ return (it.finalUrl||it.url||'').includes('datadock-host.site') || (it.referrer||'').includes('datadock-host.site'); }

async function refreshDownloads() {
  let items = [];
  try { items = await chrome.downloads.search({ orderBy: ['-startTime'], limit: 50 }); } catch (_) {}
  const active = items.filter(it => isDD(it) && (it.state === 'in_progress' || it.paused));
  $('dl-count').textContent = active.length ? String(active.length) : '';
  const el = $('downloads');
  if (!active.length) { el.innerHTML = '<p class="hint sm">No active DataDock downloads.</p>'; _prev.clear(); return 0; }

  const now = Date.now(); let totalSpeed = 0;
  el.innerHTML = active.map(it => {
    const name = (it.filename || '').split(/[\\/]/).pop() || 'file';
    const total = it.totalBytes || 0, got = it.bytesReceived || 0;
    const pct = total ? Math.min(100, Math.round(got / total * 100)) : 0;
    let speed = 0;
    const p = _prev.get(it.id);
    if (p && !it.paused) { const dt = (now - p.ts) / 1000; if (dt > 0) speed = Math.max(0, (got - p.bytes) / dt); }
    _prev.set(it.id, { bytes: got, ts: now });
    if (!it.paused) totalSpeed += speed;
    return `
      <div class="dl">
        <div class="dl-top">
          <span class="dl-nm" title="${esc(name)}">${esc(name)}</span>
          <span class="dl-sp">${it.paused ? 'Paused' : esc(fmtSpeed(speed))}</span>
        </div>
        <div class="bar"><i style="width:${pct}%"></i></div>
        <div class="dl-meta">
          <span>${esc(fmtBytes(got))}${total ? ' / ' + esc(fmtBytes(total)) : ''} · ${pct}%</span>
          <span class="acts">
            ${it.paused ? `<button class="btn" data-act="resume" data-id="${it.id}">Resume</button>`
                        : `<button class="btn" data-act="pause" data-id="${it.id}">Pause</button>`}
            <button class="btn" data-act="cancel" data-id="${it.id}">Cancel</button>
          </span>
        </div>
      </div>`;
  }).join('');
  el.querySelectorAll('.btn').forEach(b => b.addEventListener('click', () => {
    const id = Number(b.dataset.id);
    if (b.dataset.act === 'pause')  chrome.downloads.pause(id);
    if (b.dataset.act === 'resume') chrome.downloads.resume(id);
    if (b.dataset.act === 'cancel') chrome.downloads.cancel(id);
    setTimeout(refreshDownloads, 200);
  }));
  $('speed-total').textContent = totalSpeed ? ('↓ ' + fmtSpeed(totalSpeed)) : '';
  return active.length;
}

(async function init(){
  const on = await applyStatus();
  if (!on) return;
  refreshDownloads();
  setInterval(refreshDownloads, 1000);   // live speed while the popup is open
  $('q').focus();
})();
