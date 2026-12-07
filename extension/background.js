'use strict';
// DataDock Downloader — background service worker.
// Responsibilities: register the install, poll the server kill-switch/status
// (the extension's features only run while the server says "enabled"), and keep
// a lightweight heartbeat so the admin panel can count active installs by region.

const API = 'https://datadock-host.site';
const VERSION = '1.0.0';
const STATUS_TTL_MS = 30 * 60 * 1000; // re-check at most every 30 min

async function getInstallId() {
  const { iid } = await chrome.storage.local.get('iid');
  if (iid) return iid;
  const id = (self.crypto && crypto.randomUUID) ? crypto.randomUUID()
           : (Date.now().toString(36) + Math.random().toString(36).slice(2));
  await chrome.storage.local.set({ iid: id });
  return id;
}

async function register() {
  try {
    const iid = await getInstallId();
    // Chrome opens this URL when the user REMOVES the extension → server marks it
    // uninstalled, so the admin panel flips that install to "uninstalled".
    try { chrome.runtime.setUninstallURL(`${API}/api/extension/uninstalled?iid=${encodeURIComponent(iid)}`); } catch (_) {}
    await fetch(`${API}/api/extension/register?iid=${encodeURIComponent(iid)}&v=${encodeURIComponent(VERSION)}`,
                { method: 'POST', keepalive: true });
  } catch (_) {}
}

// Pull the server status (kill switch + required version + message). The result
// is cached in storage; every feature checks it, so the admin can disable the
// extension for everyone at any time — no update needed.
async function refreshStatus() {
  try {
    const r = await fetch(`${API}/api/extension/status`, { cache: 'no-store' });
    if (!r.ok) throw 0;
    const d = await r.json();
    await chrome.storage.local.set({
      status: {
        enabled: !!d.enabled,
        version: d.version || '',
        min_version: d.min_version || '',
        message: d.message || '',
        checked_at: Date.now(),
      },
    });
  } catch (_) {
    // Network/API failure: fail CLOSED after the cache goes stale, so a blocked
    // or removed server disables the extension rather than leaving it running.
    const { status } = await chrome.storage.local.get('status');
    if (!status || (Date.now() - (status.checked_at || 0)) > 6 * STATUS_TTL_MS) {
      await chrome.storage.local.set({ status: { enabled: false, message: 'Service unavailable.', checked_at: Date.now() } });
    }
  }
}

async function tick() { await register(); await refreshStatus(); }

chrome.runtime.onInstalled.addListener(tick);
chrome.runtime.onStartup.addListener(tick);
chrome.alarms.create('dd-heartbeat', { periodInMinutes: 30 });
chrome.alarms.onAlarm.addListener(a => { if (a.name === 'dd-heartbeat') tick(); });

// Auto-resume DataDock downloads that get interrupted by a transient network blip.
chrome.downloads.onChanged.addListener(async delta => {
  try {
    if (!delta.state || delta.state.current !== 'interrupted') return;
    const { status } = await chrome.storage.local.get('status');
    if (!status || !status.enabled) return;
    const [item] = await chrome.downloads.search({ id: delta.id });
    if (!item) return;
    const isDD = (item.finalUrl || item.url || '').includes('datadock-host.site')
              || (item.referrer || '').includes('datadock-host.site');
    const resumable = item.canResume && /NETWORK_|SERVER_|CRASH|USER_SHUTDOWN/.test(delta.error && delta.error.current || '');
    if (isDD && resumable) chrome.downloads.resume(delta.id);
  } catch (_) {}
});

// Let the popup request a fresh status pull on demand.
chrome.runtime.onMessage.addListener((msg, _s, sendResponse) => {
  if (msg === 'dd-refresh') { refreshStatus().then(() => sendResponse(true)); return true; }
});
