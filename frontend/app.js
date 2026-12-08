'use strict';

// ── Constants ─────────────────────────────────────────────────────────────────
const CHUNK_SIZE   = 10 * 1024 * 1024;
const MAX_BYTES    = 500 * 1024 * 1024 * 1024; // 500 GB frontend guard
const MAX_CONC     = 6;   // parallel chunk uploads — uses full available bandwidth
const MAX_RETRIES  = 6;   // retries per chunk before giving up
const SAMPLE_BYTES = 512 * 1024;
const LS_KEY       = 'datadock_apikey';

// ── State ─────────────────────────────────────────────────────────────────────
let apiKey = localStorage.getItem(LS_KEY) || '';
let userRole = 'admin';
let activeUploaders = [];
let uploadsChart = null;
let maxUploadBytes = MAX_BYTES;  // replaced by the admin-configured limit at startup

// ── Helpers ───────────────────────────────────────────────────────────────────

function formatBytes(b) {
  if (!b || b === 0) return '0 B';
  if (b < 1024)       return b + ' B';
  if (b < 1048576)    return (b / 1024).toFixed(1) + ' KB';
  if (b < 1073741824) return (b / 1048576).toFixed(1) + ' MB';
  return (b / 1073741824).toFixed(2) + ' GB';
}

function formatDate(iso) {
  if (!iso) return '';
  return new Date(iso).toLocaleDateString('en-US', { year: 'numeric', month: 'short', day: 'numeric' });
}

const FILE_TYPES = {
  zip:  { fa: 'fa-file-zipper',     color: '#f59e0b' },
  rar:  { fa: 'fa-file-zipper',     color: '#f59e0b' },
  gz:   { fa: 'fa-file-zipper',     color: '#f59e0b' },
  tar:  { fa: 'fa-file-zipper',     color: '#f59e0b' },
  '7z': { fa: 'fa-file-zipper',     color: '#f59e0b' },
  mp4:  { fa: 'fa-file-video',      color: '#ef4444' },
  mkv:  { fa: 'fa-file-video',      color: '#ef4444' },
  avi:  { fa: 'fa-file-video',      color: '#ef4444' },
  mov:  { fa: 'fa-file-video',      color: '#ef4444' },
  webm: { fa: 'fa-file-video',      color: '#ef4444' },
  mp3:  { fa: 'fa-file-audio',      color: '#8b5cf6' },
  wav:  { fa: 'fa-file-audio',      color: '#8b5cf6' },
  flac: { fa: 'fa-file-audio',      color: '#8b5cf6' },
  aac:  { fa: 'fa-file-audio',      color: '#8b5cf6' },
  jpg:  { fa: 'fa-file-image',      color: '#0ea5e9' },
  jpeg: { fa: 'fa-file-image',      color: '#0ea5e9' },
  png:  { fa: 'fa-file-image',      color: '#0ea5e9' },
  gif:  { fa: 'fa-file-image',      color: '#0ea5e9' },
  webp: { fa: 'fa-file-image',      color: '#0ea5e9' },
  svg:  { fa: 'fa-file-image',      color: '#0ea5e9' },
  pdf:  { fa: 'fa-file-pdf',        color: '#dc2626' },
  doc:  { fa: 'fa-file-word',       color: '#2563eb' },
  docx: { fa: 'fa-file-word',       color: '#2563eb' },
  xls:  { fa: 'fa-file-excel',      color: '#16a34a' },
  xlsx: { fa: 'fa-file-excel',      color: '#16a34a' },
  csv:  { fa: 'fa-file-csv',        color: '#16a34a' },
  ppt:  { fa: 'fa-file-powerpoint', color: '#ea580c' },
  pptx: { fa: 'fa-file-powerpoint', color: '#ea580c' },
  txt:  { fa: 'fa-file-lines',      color: '#64748b' },
  md:   { fa: 'fa-file-lines',      color: '#64748b' },
  js:   { fa: 'fa-file-code',       color: '#6366f1' },
  ts:   { fa: 'fa-file-code',       color: '#6366f1' },
  py:   { fa: 'fa-file-code',       color: '#6366f1' },
  html: { fa: 'fa-file-code',       color: '#6366f1' },
  css:  { fa: 'fa-file-code',       color: '#6366f1' },
  json: { fa: 'fa-file-code',       color: '#6366f1' },
  exe:  { fa: 'fa-gear',            color: '#4b5563' },
  msi:  { fa: 'fa-gear',            color: '#4b5563' },
  dmg:  { fa: 'fa-compact-disc',    color: '#4b5563' },
  iso:  { fa: 'fa-compact-disc',    color: '#4b5563' },
  apk:  { fa: 'fa-mobile-screen',   color: '#16a34a' },
  nsp:  { fa: 'fa-gamepad',         color: '#dc2626' },
  xci:  { fa: 'fa-gamepad',         color: '#dc2626' },
  rom:  { fa: 'fa-gamepad',         color: '#dc2626' },
};

function fileIcon(name) {
  const ext = (name || '').split('.').pop().toLowerCase();
  const t = FILE_TYPES[ext] || { fa: 'fa-file', color: '#64748b' };
  return `<i class="fa-solid ${t.fa}" style="color:${t.color}"></i>`;
}

async function fingerprint(file) {
  const parts = [
    file.slice(0, SAMPLE_BYTES),
    file.slice(Math.max(0, file.size - SAMPLE_BYTES)),
    new Blob([`${file.size}:${file.name}`]),
  ];
  const buf = await new Blob(parts).arrayBuffer();
  const hash = await crypto.subtle.digest('SHA-256', buf);
  return Array.from(new Uint8Array(hash)).map(b => b.toString(16).padStart(2, '0')).join('');
}

async function apiFetch(method, path, body = null) {
  const opts = { method, headers: { 'X-API-Key': apiKey } };
  if (body !== null && method !== 'GET') {
    opts.headers['Content-Type'] = 'application/json';
    opts.body = JSON.stringify(body);
  }
  const res = await fetch(path, opts);
  if (!res.ok) {
    const err = await res.json().catch(() => ({ detail: res.statusText }));
    throw new Error(err.detail || `HTTP ${res.status}`);
  }
  return res.json();
}

function sleep(ms) { return new Promise(r => setTimeout(r, ms)); }

// ── ChunkedUploader ────────────────────────────────────────────────────────────

class ChunkedUploader extends EventTarget {
  constructor(file) {
    super();
    this.file      = file;
    this.uploadId  = null;
    this.aborted   = false;
    this.completedParts = new Map();
    this.chunkProgress  = new Map();
    this._xhr           = null;
    this._paused        = false;
    this._pauseWaiters  = [];
  }

  emit(name, detail = {}) {
    this.dispatchEvent(new CustomEvent(name, { detail }));
  }

  pause() {
    if (this.aborted || this._paused) return;
    this._paused = true;
    this.emit('status', { status: 'paused' });
  }

  resume() {
    if (!this._paused) return;
    this._paused = false;
    this._pauseWaiters.splice(0).forEach(r => r());
    this.emit('status', { status: 'uploading' });
  }

  _waitIfPaused() {
    if (!this._paused) return Promise.resolve();
    return new Promise(r => this._pauseWaiters.push(r));
  }

  async start() {
    this.emit('status', { status: 'hashing' });
    const hash = await fingerprint(this.file);

    this.emit('status', { status: 'initializing' });
    const init = await apiFetch('POST', '/api/upload/init', {
      filename:     this.file.name,
      file_size:    this.file.size,
      file_hash:    hash,
      content_type: this.file.type || 'application/octet-stream',
    });

    this.uploadId = init.upload_id;
    for (const p of (init.completed_parts || [])) {
      this.completedParts.set(p.part_number, p.etag);
    }

    const totalParts = Math.ceil(this.file.size / CHUNK_SIZE);
    if (init.resuming && this.completedParts.size > 0) {
      this.emit('resuming', { done: this.completedParts.size, total: totalParts });
    }

    this.emit('status', { status: 'uploading' });
    this._emitProgress(totalParts);
    await this._uploadAllParts(totalParts);
    if (this.aborted) return;

    this.emit('status', { status: 'completing' });
    const result = await apiFetch('POST', `/api/upload/${this.uploadId}/complete`);
    this.emit('done', result);
  }

  async _uploadAllParts(totalParts) {
    const pending = [];
    for (let i = 1; i <= totalParts; i++) {
      if (!this.completedParts.has(i)) pending.push(i);
    }
    if (!pending.length) return;

    let qi = 0;
    const workers = Array.from({ length: Math.min(MAX_CONC, pending.length) }, async () => {
      while (qi < pending.length && !this.aborted) {
        const pn = pending[qi++];
        await this._uploadPartRetry(pn, totalParts);
      }
    });
    await Promise.all(workers);
  }

  async _uploadPartRetry(partNum, totalParts) {
    for (let attempt = 0; attempt < MAX_RETRIES; attempt++) {
      await this._waitIfPaused();   // hold here while offline
      if (this.aborted) throw new Error('Aborted');
      try {
        await this._uploadPart(partNum, totalParts);
        return;
      } catch (err) {
        if (this.aborted) throw err;
        if (attempt === MAX_RETRIES - 1) throw err;
        // If we're offline, pause and wait for reconnect instead of sleeping
        if (!navigator.onLine) {
          this.pause();
          await this._waitIfPaused();
        } else {
          await sleep(1000 * 2 ** attempt);
        }
      }
    }
  }

  async _uploadPart(partNum, totalParts) {
    const start = (partNum - 1) * CHUNK_SIZE;
    const end   = Math.min(start + CHUNK_SIZE, this.file.size);
    const blob  = this.file.slice(start, end);

    const result = await this._xhrPost(
      `/api/upload/${this.uploadId}/chunk/${partNum}`,
      blob, partNum, totalParts
    );

    this.completedParts.set(partNum, result.etag);
    this.chunkProgress.delete(partNum);
    this._emitProgress(totalParts);
  }

  _xhrPost(url, blob, partNum, totalParts) {
    return new Promise((resolve, reject) => {
      if (this.aborted) return reject(new Error('Aborted'));

      const xhr = new XMLHttpRequest();
      xhr.open('POST', url);
      xhr.setRequestHeader('X-API-Key', apiKey);
      xhr.setRequestHeader('Content-Type', 'application/octet-stream');

      xhr.upload.addEventListener('progress', e => {
        if (e.lengthComputable) {
          this.chunkProgress.set(partNum, e.loaded);
          this._emitProgress(totalParts);
        }
      });

      xhr.addEventListener('load', () => {
        if (xhr.status >= 200 && xhr.status < 300) resolve(JSON.parse(xhr.responseText));
        else reject(new Error(`HTTP ${xhr.status}`));
      });

      xhr.addEventListener('error',  () => reject(new Error('Network error')));
      xhr.addEventListener('abort',  () => reject(new Error('Aborted')));
      xhr.send(blob);
      this._xhr = xhr;
    });
  }

  _emitProgress(totalParts) {
    let bytes = 0;
    for (const [pn] of this.completedParts) {
      const s = (pn - 1) * CHUNK_SIZE;
      bytes += Math.min(s + CHUNK_SIZE, this.file.size) - s;
    }
    for (const [, b] of this.chunkProgress) bytes += b;
    this.emit('progress', {
      uploaded: bytes,
      total:    this.file.size,
      percent:  Math.min(100, Math.round((bytes / this.file.size) * 100)),
    });
  }

  abort() {
    this.aborted = true;
    if (this._xhr) this._xhr.abort();
    if (this.uploadId) apiFetch('DELETE', `/api/upload/${this.uploadId}`).catch(() => {});
    this.emit('status', { status: 'aborted' });
  }
}

// ── Upload UI ─────────────────────────────────────────────────────────────────

function buildUploadItem(file) {
  const el = document.createElement('div');
  el.className = 'upload-item';
  el.innerHTML = `
    <div class="upload-item-header">
      <div class="file-icon-badge">${fileIcon(file.name)}</div>
      <div class="file-meta">
        <div class="file-name" title="${escHtml(file.name)}">${escHtml(file.name)}</div>
        <div class="file-size-label">${formatBytes(file.size)}</div>
      </div>
      <div class="item-actions">
        <span class="status-badge hashing">Hashing…</span>
        <button class="btn-sm danger abort-btn">Cancel</button>
      </div>
    </div>
    <div class="progress-wrap"><div class="progress-bar" style="width:0%"></div></div>
    <div class="progress-labels">
      <span class="pct-text">0%</span>
      <span class="spd-text"></span>
    </div>`;
  return el;
}

function attachUploaderEvents(uploader, el) {
  const badge    = el.querySelector('.status-badge');
  const bar      = el.querySelector('.progress-bar');
  const pctText  = el.querySelector('.pct-text');
  const spdText  = el.querySelector('.spd-text');
  const abortBtn = el.querySelector('.abort-btn');
  let lastBytes = 0, lastTime = Date.now();

  abortBtn.addEventListener('click', () => uploader.abort());

  uploader.addEventListener('status', e => {
    const s = e.detail.status;
    badge.className = `status-badge ${s}`;
    badge.textContent = {
      hashing: 'Hashing…', initializing: 'Starting…', uploading: 'Uploading',
      paused: 'Connection lost — reconnecting…',
      resuming: 'Resuming…', completing: 'Finalizing…', done: 'Done',
      error: 'Error', aborted: 'Cancelled',
    }[s] || s;
    if (s === 'aborted') { abortBtn.remove(); bar.classList.add('error'); }
  });

  uploader.addEventListener('resuming', e => {
    badge.className = 'status-badge resuming';
    badge.textContent = `Resuming (${e.detail.done}/${e.detail.total} parts)`;
  });

  uploader.addEventListener('progress', e => {
    const { uploaded, percent } = e.detail;
    bar.style.width = percent + '%';
    pctText.textContent = percent + '%';
    const now = Date.now(), dt = (now - lastTime) / 1000;
    if (dt >= 1) {
      spdText.textContent = formatBytes(Math.max(0, (uploaded - lastBytes) / dt)) + '/s';
      lastBytes = uploaded; lastTime = now;
    }
  });

  uploader.addEventListener('done', e => {
    const { share_url, direct_url, filename } = e.detail;
    bar.style.width = '100%';
    bar.classList.add('success');
    badge.className = 'status-badge done';
    badge.textContent = 'Done';
    abortBtn.remove();
    pctText.textContent = '100%';
    spdText.textContent = '';

    const doneRow = document.createElement('div');
    doneRow.className = 'done-row';
    doneRow.innerHTML = `
      <button class="done-link-btn" data-url="${window.location.origin}${share_url}">🔗 Copy Share Link</button>
      <button class="done-direct-btn" data-url="${direct_url}">⬇️ Copy Direct Link</button>`;

    doneRow.querySelector('.done-link-btn').addEventListener('click', e => {
      navigator.clipboard.writeText(e.target.dataset.url);
      e.target.textContent = '✓ Copied!';
      setTimeout(() => { e.target.textContent = '🔗 Copy Share Link'; }, 2000);
    });
    doneRow.querySelector('.done-direct-btn').addEventListener('click', e => {
      navigator.clipboard.writeText(e.target.dataset.url);
      e.target.textContent = '✓ Copied!';
      setTimeout(() => { e.target.textContent = '⬇️ Copy Direct Link'; }, 2000);
    });

    el.appendChild(doneRow);
    loadDashboard();
  });
}

async function startUpload(file) {
  if (file.size > maxUploadBytes) {
    const gb = parseFloat((maxUploadBytes / 1073741824).toFixed(2));
    alert(`"${file.name}" exceeds the ${gb} GB limit.`);
    return;
  }
  const queue = document.getElementById('upload-queue');
  const wrap  = document.getElementById('upload-queue-wrap');
  const el = buildUploadItem(file);
  queue.appendChild(el);
  wrap.hidden = false;

  const uploader = new ChunkedUploader(file);
  activeUploaders.push(uploader);
  attachUploaderEvents(uploader, el);

  try {
    await uploader.start();
  } catch (err) {
    if (!uploader.aborted) {
      el.querySelector('.status-badge').className = 'status-badge error';
      el.querySelector('.status-badge').textContent = 'Error';
      el.querySelector('.progress-bar').classList.add('error');
      el.querySelector('.spd-text').textContent = err.message;
      el.querySelector('.abort-btn')?.remove();
    }
  } finally {
    activeUploaders = activeUploaders.filter(u => u !== uploader);
  }
}

// ── Dashboard ─────────────────────────────────────────────────────────────────

async function loadDashboard() {
  try {
    const [stats, recent] = await Promise.all([
      apiFetch('GET', '/api/stats'),
      apiFetch('GET', '/api/files?limit=6'),
    ]);
    document.getElementById('stat-files').textContent     = stats.total_files.toLocaleString();
    document.getElementById('stat-storage').textContent   = formatBytes(stats.total_size);
    document.getElementById('stat-downloads').textContent = stats.total_downloads.toLocaleString();
    renderChart(stats.uploads_per_day);
    _renderRecentFiles(recent);
  } catch (e) {
    console.error('Dashboard error:', e);
  }
  // Refresh report badge count
  if (userRole === 'admin') {
    apiFetch('GET', '/api/admin/reports?status=open')
      .then(d => {
        const badge = document.getElementById('rpt-nav-badge');
        if (badge) { badge.hidden = !d.open_count; badge.textContent = d.open_count; }
      })
      .catch(() => {});
  }
}

function renderChart(data) {
  const ctx = document.getElementById('uploads-chart').getContext('2d');
  if (uploadsChart) uploadsChart.destroy();
  uploadsChart = new Chart(ctx, {
    type: 'bar',
    data: {
      labels: data.map(d => d.date),
      datasets: [{
        label: 'Files',
        data: data.map(d => d.count),
        backgroundColor: 'rgba(99,102,241,0.85)',
        borderRadius: 6,
        borderSkipped: false,
      }],
    },
    options: {
      responsive: true,
      plugins: { legend: { display: false } },
      scales: {
        y: { beginAtZero: true, ticks: { stepSize: 1, precision: 0 }, grid: { color: '#e2e8f0' } },
        x: { grid: { display: false } },
      },
    },
  });
}

function _renderRecentFiles(files) {
  const el = document.getElementById('recent-files');
  if (!files.length) {
    el.innerHTML = '<p style="padding:1rem;color:var(--muted);font-size:.875rem">No files yet. Upload something!</p>';
    return;
  }
  el.innerHTML = files.map(f => `
    <div class="recent-file-row">
      <span class="rf-icon">${fileIcon(f.filename)}</span>
      <span class="rf-name">${escHtml(f.filename)}</span>
      <span class="rf-size">${formatBytes(f.file_size)}</span>
      <span class="rf-date">${formatDate(f.completed_at)}</span>
    </div>`).join('');
}

// ── File list ─────────────────────────────────────────────────────────────────

function _buildFileRow(f, canDelete, showUploader = false, canRename = false) {
  const meta = providerMeta(f.storage_name || '');
  const uploaderCell = showUploader
    ? `<td><span class="uploader-chip">${f.uploaded_by ? escHtml(f.uploaded_by) : '<span style="color:var(--muted)">—</span>'}</span></td>`
    : '';
  const tr = document.createElement('tr');
  tr.innerHTML = `
    <td><span class="tf-icon">${fileIcon(f.filename)}</span><span class="tf-name">${escHtml(f.filename)}</span></td>
    <td>${formatBytes(f.file_size)}</td>
    <td><span class="sp-chip" title="${escHtml(f.storage_name || 'Default (env)')}"><i class="fa-solid ${meta.icon}" style="color:${meta.color}"></i> ${escHtml(f.storage_name || 'Default')}</span></td>
    ${uploaderCell}
    <td>${formatDate(f.completed_at)}</td>
    <td>${(f.views || 0).toLocaleString()}</td>
    <td>${(f.downloads || 0).toLocaleString()}</td>
    <td class="tf-actions">
      ${f.share_id ? `<button class="btn-share">Share</button>` : ''}
      <button class="btn-direct">Direct</button>
      ${canRename ? '<button class="btn-rename">Rename</button>' : ''}
      ${canDelete ? '<button class="btn-delete">Delete</button>' : ''}
    </td>`;

  if (f.share_id) {
    const shareUrl = `${window.location.origin}/f/${f.share_id}`;
    tr.querySelector('.btn-share').addEventListener('click', e => {
      navigator.clipboard.writeText(shareUrl);
      e.target.textContent = 'Copied!';
      setTimeout(() => { e.target.textContent = 'Share'; }, 2000);
    });
  }

  tr.querySelector('.btn-direct').addEventListener('click', e => {
    navigator.clipboard.writeText(f.direct_url);
    e.target.textContent = 'Copied!';
    setTimeout(() => { e.target.textContent = 'Direct'; }, 2000);
  });

  if (canRename) {
    tr.querySelector('.btn-rename').addEventListener('click', () => {
      openMemberRenameModal(f.id, f.filename, tr);
    });
  }

  if (canDelete) {
    tr.querySelector('.btn-delete').addEventListener('click', async () => {
      if (!confirm(`Delete "${f.filename}"?`)) return;
      try {
        await apiFetch('DELETE', `/api/files/${f.id}`);
        tr.remove();
        loadDashboard();
      } catch (err) { alert('Delete failed: ' + err.message); }
    });
  }

  return tr;
}

function _renderFilesTable(container, files, canDelete, showUploader = false, canRename = false) {
  const table = document.createElement('table');
  table.className = 'files-table';
  table.innerHTML = `
    <thead>
      <tr>
        <th>File</th><th>Size</th><th>Storage</th>
        ${showUploader ? '<th>Uploaded by</th>' : ''}
        <th>Date</th><th>Views</th><th>DLs</th><th>Actions</th>
      </tr>
    </thead>
    <tbody></tbody>`;
  const tbody = table.querySelector('tbody');
  files.forEach(f => tbody.appendChild(_buildFileRow(f, canDelete, showUploader, canRename)));
  container.appendChild(table);
}

function _buildFolderCard(displayName, files, canDelete = true, showUploader = false, canRename = false) {
  const totalSize = files.reduce((s, f) => s + (f.file_size || 0), 0);

  const card = document.createElement('div');
  card.className = 'folder-card';
  card.innerHTML = `
    <div class="folder-header">
      <div class="folder-title">
        <i class="fa-solid fa-folder folder-icon"></i>
        <span class="folder-name">${displayName}</span>
        <span class="folder-meta">${files.length} file${files.length !== 1 ? 's' : ''} &middot; ${formatBytes(totalSize)}</span>
      </div>
      <i class="fa-solid fa-chevron-right folder-chevron"></i>
    </div>
    <div class="folder-body" hidden></div>`;

  const header   = card.querySelector('.folder-header');
  const body     = card.querySelector('.folder-body');
  const folderIc = card.querySelector('.folder-icon');
  const chevron  = card.querySelector('.folder-chevron');
  let expanded = false;
  let rendered = false;

  header.addEventListener('click', () => {
    expanded = !expanded;
    body.hidden = !expanded;
    folderIc.className = `fa-solid ${expanded ? 'fa-folder-open' : 'fa-folder'} folder-icon`;
    chevron.className  = `fa-solid ${expanded ? 'fa-chevron-down' : 'fa-chevron-right'} folder-chevron`;
    if (expanded && !rendered) {
      rendered = true;
      _renderFilesTable(body, files, canDelete, showUploader, canRename);
    }
  });

  return card;
}

function _buildAllFilesFolder() {
  const card = document.createElement('div');
  card.className = 'folder-card folder-card-all';
  card.innerHTML = `
    <div class="folder-header">
      <div class="folder-title">
        <i class="fa-solid fa-folder-tree folder-icon-all"></i>
        <span class="folder-name">All Files</span>
        <span class="folder-meta">All team uploads</span>
      </div>
      <i class="fa-solid fa-chevron-right folder-chevron"></i>
    </div>
    <div class="folder-body" hidden></div>`;

  const header   = card.querySelector('.folder-header');
  const body     = card.querySelector('.folder-body');
  const folderIc = card.querySelector('.folder-icon-all');
  const chevron  = card.querySelector('.folder-chevron');
  let expanded = false;
  let rendered = false;

  header.addEventListener('click', async () => {
    expanded = !expanded;
    body.hidden = !expanded;
    chevron.className = `fa-solid ${expanded ? 'fa-chevron-down' : 'fa-chevron-right'} folder-chevron`;

    if (expanded && !rendered) {
      rendered = true;
      body.innerHTML = '<p style="padding:1rem 1.1rem;color:var(--muted);font-size:.875rem">Loading…</p>';
      try {
        const all = await apiFetch('GET', '/api/files?all=1');
        body.innerHTML = '';
        if (!all.length) {
          body.innerHTML = '<p style="padding:1rem 1.1rem;color:var(--muted);font-size:.875rem;text-align:center">No files yet.</p>';
        } else {
          // Update meta badge with real count
          card.querySelector('.folder-meta').textContent =
            `${all.length} file${all.length !== 1 ? 's' : ''} · ${formatBytes(all.reduce((s, f) => s + (f.file_size || 0), 0))}`;
          _renderFilesTable(body, all, false, true); // no delete, show uploader
        }
      } catch (e) {
        body.innerHTML = `<p style="color:var(--danger);padding:1rem">Failed: ${e.message}</p>`;
        rendered = false; // allow retry on next click
        expanded = false;
        body.hidden = true;
        chevron.className = 'fa-solid fa-chevron-right folder-chevron';
      }
    }
  });

  return card;
}

async function loadFileList() {
  const list = document.getElementById('file-list');
  try {
    const files = await apiFetch('GET', '/api/files');
    list.innerHTML = '';

    // "All Files" folder is visible to everyone (admin + members)
    list.appendChild(_buildAllFilesFolder());

    if (userRole === 'admin') {
      if (!files.length) return;
      // Group by named uploader only — unattributed files appear in All Files above
      const groups = new Map();
      for (const f of files) {
        const key = f.uploaded_by || null;
        if (!key) continue; // skip unattributed — covered by All Files
        if (!groups.has(key)) groups.set(key, []);
        groups.get(key).push(f);
      }
      const sorted = [...groups.entries()].sort(([a], [b]) => a.localeCompare(b));
      for (const [name, groupFiles] of sorted) {
        list.appendChild(_buildFolderCard(name, groupFiles));
      }
    } else {
      // Members: also show their own "My Files" folder (with rename permission)
      list.appendChild(_buildFolderCard(
        'My Files', files, false, false, true
      ));
    }
  } catch (e) {
    list.innerHTML = `<p style="color:var(--danger);padding:1rem">Failed: ${e.message}</p>`;
  }
}

// ── URL Import ────────────────────────────────────────────────────────────────

function buildImportItem(filename, total) {
  const el = document.createElement('div');
  el.className = 'upload-item';
  el.innerHTML = `
    <div class="upload-item-header">
      <div class="file-icon-badge"><i class="fa-solid fa-link" style="color:#6366f1"></i></div>
      <div class="file-meta">
        <div class="file-name" title="${escHtml(filename)}">${escHtml(filename)}</div>
        <div class="file-size-label">${total ? formatBytes(total) : 'Size unknown'}</div>
      </div>
      <div class="item-actions">
        <span class="status-badge initializing">Connecting…</span>
        <button class="btn-sm danger abort-btn">Cancel</button>
      </div>
    </div>
    <div class="progress-wrap"><div class="progress-bar" style="width:0%"></div></div>
    <div class="progress-labels">
      <span class="pct-text">0%</span>
      <span class="spd-text"></span>
    </div>`;
  return el;
}

// ── Import persistence (survive page refresh) ─────────────────────────────────

const LS_IMPORTS_KEY = 'datadock_pending_imports';

function _saveImport(upload_id, filename, total, url) {
  const list = JSON.parse(localStorage.getItem(LS_IMPORTS_KEY) || '[]');
  if (!list.find(i => i.upload_id === upload_id)) {
    list.push({ upload_id, filename, total });
    localStorage.setItem(LS_IMPORTS_KEY, JSON.stringify(list));
  }
}

function _removeImport(upload_id) {
  const list = JSON.parse(localStorage.getItem(LS_IMPORTS_KEY) || '[]');
  localStorage.setItem(LS_IMPORTS_KEY, JSON.stringify(list.filter(i => i.upload_id !== upload_id)));
}

function _attachImportPoll(upload_id, filename, total, url, el) {
  const badge    = el.querySelector('.status-badge');
  const bar      = el.querySelector('.progress-bar');
  const pct      = el.querySelector('.pct-text');
  const spd      = el.querySelector('.spd-text');
  const abortBtn = el.querySelector('.abort-btn');

  let lastBytes = 0, lastTime = Date.now();
  let cancelled = false;
  let failStreak = 0;

  abortBtn.addEventListener('click', async () => {
    if (cancelled) return;
    cancelled = true;
    clearInterval(poll);
    _removeImport(upload_id);
    abortBtn.remove();
    badge.className = 'status-badge aborted';
    badge.textContent = 'Cancelled';
    bar.classList.add('error');
    spd.textContent = '';
    try { await apiFetch('DELETE', `/api/upload/${upload_id}`); } catch {}
  });

  const poll = setInterval(async () => {
    if (cancelled) { clearInterval(poll); return; }
    let prog;
    try {
      prog = await apiFetch('GET', `/api/import/${upload_id}/status`);
      if (failStreak > 0) {
        failStreak = 0;
        badge.className = 'status-badge uploading';
        badge.textContent = 'Downloading…';
      }
    } catch {
      failStreak++;
      if (failStreak >= 3) {
        badge.className = 'status-badge paused';
        badge.textContent = 'Connection lost — reconnecting…';
      }
      return;
    }

    const { status, bytes_done = 0, total: tot = (total || 0), error } = prog;

    // Update filename label if server detected a different name
    if (prog.filename && prog.filename !== filename) {
      const nameEl = el.querySelector('.file-name');
      if (nameEl) nameEl.textContent = prog.filename;
    }

    const now = Date.now(), dt = (now - lastTime) / 1000;
    if (dt >= 1 && bytes_done > lastBytes) {
      spd.textContent = formatBytes((bytes_done - lastBytes) / dt) + '/s';
      lastBytes = bytes_done; lastTime = now;
    }

    if (status === 'analyzing') {
      badge.className = 'status-badge initializing';
      badge.textContent = 'Scanning page…';
      pct.textContent = 'Opening download page with browser…';
    } else if (status === 'importing') {
      badge.className = 'status-badge uploading';
      badge.textContent = 'Downloading…';
      if (tot) {
        const pctVal = Math.min(99, Math.round((bytes_done / tot) * 100));
        bar.classList.remove('indeterminate');
        bar.style.width = pctVal + '%';
        pct.textContent = `${formatBytes(bytes_done)} / ${formatBytes(tot)} (${pctVal}%)`;
      } else {
        bar.classList.add('indeterminate');
        pct.textContent = formatBytes(bytes_done);
      }
    } else if (status === 'completing') {
      badge.className = 'status-badge completing';
      badge.textContent = 'Finalizing…';
      bar.classList.remove('indeterminate');
      bar.style.width = '99%';
      pct.textContent = '99%';
    } else if (status === 'completed') {
      clearInterval(poll);
      _removeImport(upload_id);
      abortBtn.remove();
      bar.classList.remove('indeterminate');
      bar.style.width = '100%';
      bar.classList.add('success');
      badge.className = 'status-badge done';
      badge.textContent = 'Done';
      pct.textContent = '100%';
      spd.textContent = '';

      const doneRow = document.createElement('div');
      doneRow.className = 'done-row';
      doneRow.innerHTML = `
        <button class="done-link-btn" data-url="${window.location.origin}${prog.share_url}">🔗 Copy Share Link</button>
        <button class="done-direct-btn" data-url="${prog.direct_url}">⬇️ Copy Direct Link</button>`;
      doneRow.querySelector('.done-link-btn').addEventListener('click', e => {
        navigator.clipboard.writeText(e.target.dataset.url);
        e.target.textContent = '✓ Copied!';
        setTimeout(() => { e.target.textContent = '🔗 Copy Share Link'; }, 2000);
      });
      doneRow.querySelector('.done-direct-btn').addEventListener('click', e => {
        navigator.clipboard.writeText(e.target.dataset.url);
        e.target.textContent = '✓ Copied!';
        setTimeout(() => { e.target.textContent = '⬇️ Copy Direct Link'; }, 2000);
      });
      el.appendChild(doneRow);
      loadDashboard();
    } else if (status === 'failed' || status === 'aborted') {
      clearInterval(poll);
      _removeImport(upload_id);
      abortBtn.remove();
      if (status === 'aborted') return;
      bar.classList.add('error');
      badge.className = 'status-badge error';
      badge.textContent = 'Failed';
      spd.textContent = '';
      const errDiv = document.createElement('div');
      errDiv.className = 'import-fail-msg';
      errDiv.innerHTML = `<i class="fa-solid fa-circle-exclamation"></i> ${escHtml(error || 'Unknown error')}`;
      el.appendChild(errDiv);

      if (error && (error.includes('IP-locked') || error.includes('403'))) {
        const relayBtn = document.createElement('button');
        relayBtn.className = 'btn-primary relay-btn';
        relayBtn.innerHTML = '<i class="fa-solid fa-share-nodes"></i> Try Browser Fetch';
        relayBtn.addEventListener('click', () => {
          errDiv.remove();
          relayBtn.remove();
          bar.classList.remove('error');
          startBrowserRelay(url, filename, el);
        });
        el.appendChild(relayBtn);
      }
    }
  }, 2000);
}

function resumePendingImports() {
  const list = JSON.parse(localStorage.getItem(LS_IMPORTS_KEY) || '[]');
  if (!list.length) return;
  const queue = document.getElementById('import-queue');
  const wrap  = document.getElementById('upload-queue-wrap');
  list.forEach(({ upload_id, filename, total, url }) => {
    const el = buildImportItem(filename, total);
    const badge = el.querySelector('.status-badge');
    badge.className = 'status-badge resuming';
    badge.textContent = 'Reconnecting…';
    queue.prepend(el);
    wrap.hidden = false;
    _attachImportPoll(upload_id, filename, total, url, el);
  });
}

async function startImport(url, filename) {
  const errEl = document.getElementById('import-error');
  const queue = document.getElementById('import-queue');
  const wrap  = document.getElementById('upload-queue-wrap');
  errEl.textContent = '';

  let initData;
  try {
    initData = await apiFetch('POST', '/api/import', { url, filename: filename || null });
  } catch (e) {
    errEl.textContent = e.message;
    return;
  }

  const { upload_id, filename: detectedName, total } = initData;
  // Always display the name the user typed; fall back to server-detected name
  const displayName = filename || detectedName;
  _saveImport(upload_id, displayName, total, url);

  const el = buildImportItem(displayName, total);
  queue.prepend(el);
  wrap.hidden = false;
  _attachImportPoll(upload_id, displayName, total, url, el);
}

async function startBrowserRelay(url, filename, el) {
  const badge    = el.querySelector('.status-badge');
  const bar      = el.querySelector('.progress-bar');
  const pct      = el.querySelector('.pct-text');
  const spd      = el.querySelector('.spd-text');
  const actions  = el.querySelector('.item-actions');

  // Add cancel button
  const abortBtn = document.createElement('button');
  abortBtn.className = 'btn-sm danger abort-btn';
  abortBtn.textContent = 'Cancel';
  actions.appendChild(abortBtn);

  const controller = new AbortController();
  let relayUploadId = null;
  let aborted = false;

  abortBtn.addEventListener('click', async () => {
    if (aborted) return;
    aborted = true;
    controller.abort();
    abortBtn.remove();
    badge.className = 'status-badge aborted';
    badge.textContent = 'Cancelled';
    bar.classList.add('error');
    spd.textContent = '';
    if (relayUploadId) {
      try { await apiFetch('DELETE', `/api/upload/${relayUploadId}`); } catch {}
    }
  });

  badge.className = 'status-badge uploading';
  badge.textContent = 'Browser Fetch…';
  bar.style.width = '0%';
  spd.textContent = '';

  let resp;
  try {
    resp = await fetch(url, { signal: controller.signal });
    if (!resp.ok) throw new Error(`Server returned HTTP ${resp.status}`);
  } catch (e) {
    if (aborted) return;
    badge.className = 'status-badge error';
    badge.textContent = 'Failed';
    bar.classList.add('error');
    const errDiv = document.createElement('div');
    errDiv.className = 'import-fail-msg';
    const msg = e.toString().toLowerCase();
    if (msg.includes('failed to fetch') || msg.includes('networkerror') || msg.includes('cors')) {
      errDiv.innerHTML = `<i class="fa-solid fa-ban"></i> CORS blocked: The CDN doesn't allow browser direct access. Please download the file manually and re-upload it here.`;
    } else {
      errDiv.innerHTML = `<i class="fa-solid fa-circle-exclamation"></i> ${escHtml(e.message || '')}`;
    }
    el.appendChild(errDiv);
    return;
  }

  const ct = (resp.headers.get('content-type') || 'application/octet-stream').split(';')[0].trim();
  const relayFilename = filename ||
    (resp.headers.get('content-disposition') || '').match(/filename="?([^";\r\n]+)"?/i)?.[1] ||
    url.split('?')[0].split('/').pop() || 'downloaded_file';
  const contentLength = parseInt(resp.headers.get('content-length') || '0') || 0;

  let initData;
  try {
    initData = await apiFetch('POST', '/api/upload/relay-init', { filename: relayFilename, content_type: ct });
  } catch (e) {
    badge.className = 'status-badge error';
    badge.textContent = 'Failed';
    bar.classList.add('error');
    const errDiv = document.createElement('div');
    errDiv.className = 'import-fail-msg';
    errDiv.innerHTML = `<i class="fa-solid fa-circle-exclamation"></i> ${e.message}`;
    el.appendChild(errDiv);
    return;
  }

  relayUploadId = initData.upload_id;
  const { upload_id } = initData;
  const reader = resp.body.getReader();
  let buf = new Uint8Array(0);
  let partNumber = 0;
  let totalBytes = 0;
  let lastTime = Date.now(), lastBytes = 0;

  const uploadPart = async (data, pn) => {
    for (let attempt = 0; attempt < MAX_RETRIES; attempt++) {
      if (aborted) throw new Error('Aborted');
      try {
        const r = await fetch(`/api/upload/${upload_id}/chunk/${pn}`, {
          method: 'POST',
          headers: { 'X-API-Key': apiKey, 'Content-Type': 'application/octet-stream' },
          body: data,
        });
        if (!r.ok) throw new Error(`Chunk ${pn} failed: HTTP ${r.status}`);
        return;
      } catch (e) {
        if (aborted) throw e;
        if (attempt === MAX_RETRIES - 1) throw e;
        await sleep(1000 * (attempt + 1));
      }
    }
  };

  try {
    while (true) {
      if (aborted) break;
      const { done, value } = await reader.read();
      if (value) {
        const merged = new Uint8Array(buf.length + value.length);
        merged.set(buf);
        merged.set(value, buf.length);
        buf = merged;
        totalBytes += value.length;

        const now = Date.now();
        if (contentLength) {
          const pctVal = Math.min(99, Math.round((totalBytes / contentLength) * 100));
          bar.style.width = pctVal + '%';
          pct.textContent = pctVal + '%';
        } else {
          pct.textContent = formatBytes(totalBytes);
        }
        const dt = (now - lastTime) / 1000;
        if (dt >= 1 && totalBytes > lastBytes) {
          spd.textContent = formatBytes((totalBytes - lastBytes) / dt) + '/s';
          lastBytes = totalBytes; lastTime = now;
        }

        while (buf.length >= CHUNK_SIZE) {
          partNumber++;
          const chunk = buf.slice(0, CHUNK_SIZE);
          buf = buf.slice(CHUNK_SIZE);
          await uploadPart(chunk, partNumber);
        }
      }
      if (done) break;
    }

    if (!aborted && buf.length > 0) {
      partNumber++;
      await uploadPart(buf, partNumber);
    }

    if (aborted) return;

    if (partNumber === 0) throw new Error('Downloaded file was empty');

    badge.className = 'status-badge completing';
    badge.textContent = 'Finalizing…';
    bar.style.width = '98%';
    abortBtn.remove();

    const result = await apiFetch('POST', `/api/upload/${upload_id}/complete`, { actual_size: totalBytes });

    bar.style.width = '100%';
    bar.classList.add('success');
    badge.className = 'status-badge done';
    badge.textContent = 'Done';
    pct.textContent = '100%';
    spd.textContent = '';

    const doneRow = document.createElement('div');
    doneRow.className = 'done-row';
    doneRow.innerHTML = `
      <button class="done-link-btn" data-url="${window.location.origin}${result.share_url}"><i class="fa-solid fa-link"></i> Copy Share Link</button>
      <button class="done-direct-btn" data-url="${result.direct_url}"><i class="fa-solid fa-download"></i> Copy Direct Link</button>`;
    doneRow.querySelector('.done-link-btn').addEventListener('click', e => {
      navigator.clipboard.writeText(e.currentTarget.dataset.url);
      e.currentTarget.innerHTML = '<i class="fa-solid fa-check"></i> Copied!';
      setTimeout(() => { e.currentTarget.innerHTML = '<i class="fa-solid fa-link"></i> Copy Share Link'; }, 2000);
    });
    doneRow.querySelector('.done-direct-btn').addEventListener('click', e => {
      navigator.clipboard.writeText(e.currentTarget.dataset.url);
      e.currentTarget.innerHTML = '<i class="fa-solid fa-check"></i> Copied!';
      setTimeout(() => { e.currentTarget.innerHTML = '<i class="fa-solid fa-download"></i> Copy Direct Link'; }, 2000);
    });
    el.appendChild(doneRow);
    loadDashboard();

  } catch (e) {
    if (aborted) return;
    abortBtn.remove();
    badge.className = 'status-badge error';
    badge.textContent = 'Failed';
    bar.classList.add('error');
    const errDiv = document.createElement('div');
    errDiv.className = 'import-fail-msg';
    errDiv.innerHTML = `<i class="fa-solid fa-circle-exclamation"></i> ${e.message}`;
    el.appendChild(errDiv);
  }
}

function initImportForm() {
  document.getElementById('import-btn').addEventListener('click', () => {
    const url      = document.getElementById('import-url-input').value.trim();
    const filename = document.getElementById('import-name-input').value.trim();
    if (!url) {
      document.getElementById('import-error').textContent = 'Please enter a URL.';
      return;
    }
    document.getElementById('import-url-input').value  = '';
    document.getElementById('import-name-input').value = '';
    startImport(url, filename);
  });
  document.getElementById('import-url-input').addEventListener('keydown', e => {
    if (e.key === 'Enter') document.getElementById('import-btn').click();
  });
}

function initExtLinkForm() {
  const btn = document.getElementById('extlink-btn');
  if (!btn) return;
  // Parse "1.5 GB" / "700mb" / "1048576" into bytes. Returns null if blank/invalid.
  function parseSize(s) {
    s = (s || '').trim();
    if (!s) return null;
    const m = s.match(/^([\d.]+)\s*(b|kb|mb|gb|tb|kib|mib|gib|tib)?$/i);
    if (!m) return null;
    const n = parseFloat(m[1]);
    if (!isFinite(n) || n < 0) return null;
    const units = { b: 1, kb: 1e3, mb: 1e6, gb: 1e9, tb: 1e12,
                    kib: 1024, mib: 1024 ** 2, gib: 1024 ** 3, tib: 1024 ** 4 };
    const unit = (m[2] || 'b').toLowerCase();
    return Math.round(n * (units[unit] || 1));
  }
  async function create() {
    const urlEl  = document.getElementById('extlink-url-input');
    const nameEl = document.getElementById('extlink-name-input');
    const sizeEl = document.getElementById('extlink-size-input');
    const errEl  = document.getElementById('extlink-error');
    const resEl  = document.getElementById('extlink-result');
    errEl.textContent = ''; resEl.innerHTML = '';
    const url = urlEl.value.trim();
    if (!/^https?:\/\//i.test(url)) { errEl.textContent = 'Enter a valid http(s) link.'; return; }
    const sizeRaw = sizeEl.value.trim();
    const fileSize = parseSize(sizeRaw);
    if (sizeRaw && fileSize === null) { errEl.textContent = 'Size must look like "1.5 GB" or "700 MB".'; return; }
    btn.disabled = true;
    try {
      const r = await apiFetch('POST', '/api/external-link',
                               { url, filename: nameEl.value.trim() || null, file_size: fileSize });
      urlEl.value = ''; nameEl.value = ''; sizeEl.value = '';
      resEl.innerHTML =
        `<div class="extlink-done" style="margin-top:.75rem;padding:.75rem 1rem;border:1px solid var(--success);border-radius:8px;background:rgba(5,150,105,.07)">
           <div style="font-weight:600;color:var(--success);margin-bottom:.35rem"><i class="fa-solid fa-circle-check"></i> Share link created</div>
           <div style="display:flex;gap:.5rem;align-items:center;flex-wrap:wrap">
             <a href="${escHtml(r.share_url)}" target="_blank" rel="noopener" style="font-family:monospace;word-break:break-all">${escHtml(r.share_url)}</a>
             <button class="btn-sm extlink-copy" data-url="${escHtml(r.share_url)}"><i class="fa-regular fa-copy"></i> Copy</button>
           </div>
         </div>`;
      const cp = resEl.querySelector('.extlink-copy');
      if (cp) cp.addEventListener('click', () => {
        navigator.clipboard.writeText(cp.dataset.url);
        cp.innerHTML = '<i class="fa-solid fa-check"></i> Copied';
        setTimeout(() => { cp.innerHTML = '<i class="fa-regular fa-copy"></i> Copy'; }, 1500);
      });
    } catch (e) {
      errEl.textContent = (e && e.message) || 'Failed to create link.';
    } finally {
      btn.disabled = false;
    }
  }
  btn.addEventListener('click', create);
  document.getElementById('extlink-url-input').addEventListener('keydown', e => {
    if (e.key === 'Enter') create();
  });
  const refresh = document.getElementById('extlinks-refresh');
  if (refresh) refresh.addEventListener('click', loadExtLinksPage);
}

let _extAll = [];
let _extWired = false;

// "1.5 GB" / "700mb" / raw bytes → bytes (null = blank/invalid)
function extParseSize(s) {
  s = (s || '').trim();
  if (!s) return null;
  const m = s.match(/^([\d.]+)\s*(b|kb|mb|gb|tb|kib|mib|gib|tib)?$/i);
  if (!m) return NaN;
  const n = parseFloat(m[1]);
  if (!isFinite(n) || n < 0) return NaN;
  const u = { b:1, kb:1e3, mb:1e6, gb:1e9, tb:1e12, kib:1024, mib:1024**2, gib:1024**3, tib:1024**4 };
  return Math.round(n * (u[(m[2] || 'b').toLowerCase()] || 1));
}

async function loadExtLinksPage() {
  const el = document.getElementById('extlinks-list');
  if (!el) return;
  if (!_extWired) {
    _extWired = true;
    const s = document.getElementById('ext-search');
    if (s) s.addEventListener('input', renderExtLinks);
  }
  el.innerHTML = '<p class="dl-empty" style="padding:1.5rem">Loading…</p>';
  try {
    _extAll = await apiFetch('GET', '/api/external-links');
  } catch (e) {
    el.innerHTML = '<p class="dl-empty" style="padding:1.5rem">Failed to load.</p>';
    return;
  }
  const g = id => document.getElementById(id);
  g('ext-stat-total').textContent  = _extAll.length.toLocaleString();
  g('ext-stat-dl').textContent      = _extAll.reduce((a, r) => a + (r.downloads || 0), 0).toLocaleString();
  g('ext-stat-views').textContent   = _extAll.reduce((a, r) => a + (r.views || 0), 0).toLocaleString();
  renderExtLinks();
}

function renderExtLinks() {
  const el = document.getElementById('extlinks-list');
  if (!el) return;
  const q = (document.getElementById('ext-search')?.value || '').toLowerCase().trim();
  const rows = q
    ? _extAll.filter(r => (r.filename || '').toLowerCase().includes(q) || (r.external_url || '').toLowerCase().includes(q))
    : _extAll;
  const cnt = document.getElementById('ext-count');
  if (cnt) cnt.textContent = _extAll.length ? (rows.length + ' of ' + _extAll.length) : '';

  if (!_extAll.length) {
    el.innerHTML = '<p class="dl-empty" style="padding:1.75rem">No external links yet. Create one on the <b>Upload</b> page.</p>';
    return;
  }
  if (!rows.length) {
    el.innerHTML = '<p class="dl-empty" style="padding:1.75rem">No links match your search.</p>';
    return;
  }
  const origin = location.origin;
  el.innerHTML = rows.map(r => {
    const shareFull = origin + (r.share_url || '');
    const ext  = ((r.filename || '').split('.').pop() || '').toUpperCase().slice(0, 5) || 'LINK';
    const size = r.file_size ? formatBytes(r.file_size) : '—';
    const date = r.completed_at ? new Date(r.completed_at).toLocaleDateString() : '';
    return `
      <div class="ext-row" style="display:flex;gap:1rem;align-items:center;padding:.85rem 1rem;border-bottom:1px solid var(--border);flex-wrap:wrap">
        <span style="flex-shrink:0;font-size:.68rem;font-weight:700;letter-spacing:.03em;color:#4f46e5;background:rgba(99,102,241,.12);padding:.35rem .5rem;border-radius:6px;min-width:46px;text-align:center">${escHtml(ext)}</span>
        <div style="flex:1;min-width:200px">
          <div style="font-weight:600;word-break:break-word">${escHtml(r.filename)}</div>
          <div style="font-size:.76rem;color:var(--muted);word-break:break-all;margin-top:.1rem">
            <a href="${escHtml(r.external_url)}" target="_blank" rel="noopener nofollow" title="Open destination">${escHtml(r.external_url)}</a>
          </div>
        </div>
        <div style="display:flex;gap:1.1rem;font-size:.8rem;color:var(--muted);flex-shrink:0">
          <span title="Size">${size}</span>
          <span title="Downloads"><i class="fa-solid fa-download"></i> ${(r.downloads || 0).toLocaleString()}</span>
          <span title="Views"><i class="fa-regular fa-eye"></i> ${(r.views || 0).toLocaleString()}</span>
          <span title="Created">${date}</span>
        </div>
        <div style="display:flex;gap:.35rem;flex-wrap:wrap;flex-shrink:0">
          <button class="btn-sm ext-copy" data-url="${escHtml(shareFull)}" title="Copy DataDock share link"><i class="fa-regular fa-copy"></i></button>
          <a class="btn-sm" href="${escHtml(r.share_url || '#')}" target="_blank" rel="noopener" title="Open share page"><i class="fa-solid fa-up-right-from-square"></i></a>
          <button class="btn-sm ext-edit" data-id="${escHtml(r.id)}" title="Edit"><i class="fa-solid fa-pen"></i></button>
          <button class="btn-sm btn-danger ext-del" data-id="${escHtml(r.id)}" data-name="${escHtml(r.filename)}" title="Delete"><i class="fa-solid fa-trash"></i></button>
        </div>
      </div>`;
  }).join('');

  el.querySelectorAll('.ext-copy').forEach(b => b.addEventListener('click', () => {
    navigator.clipboard.writeText(b.dataset.url);
    const o = b.innerHTML; b.innerHTML = '<i class="fa-solid fa-check"></i>';
    setTimeout(() => { b.innerHTML = o; }, 1300);
  }));
  el.querySelectorAll('.ext-edit').forEach(b => b.addEventListener('click', () => {
    const r = _extAll.find(x => x.id === b.dataset.id);
    if (r) extOpenEdit(r);
  }));
  el.querySelectorAll('.ext-del').forEach(b => b.addEventListener('click', async () => {
    if (!confirm(`Delete external link "${b.dataset.name}"? Its DataDock share link will stop working.`)) return;
    b.disabled = true;
    try {
      await apiFetch('DELETE', `/api/files/${b.dataset.id}`);
      loadExtLinksPage();
    } catch (e) { alert('Failed to delete.'); b.disabled = false; }
  }));
}

function extOpenEdit(r) {
  const ov = document.createElement('div');
  ov.style.cssText = 'position:fixed;inset:0;z-index:9999;background:rgba(2,8,23,.55);display:flex;align-items:center;justify-content:center;padding:1rem';
  const sizeVal = r.file_size ? (r.file_size % 1e9 === 0 ? (r.file_size/1e9)+' GB'
                 : r.file_size % 1e6 === 0 ? (r.file_size/1e6)+' MB' : String(r.file_size)) : '';
  ov.innerHTML = `
    <div style="background:var(--card,#fff);border-radius:14px;max-width:520px;width:100%;box-shadow:0 20px 60px rgba(0,0,0,.3);overflow:hidden">
      <div style="padding:1rem 1.25rem;border-bottom:1px solid var(--border);font-weight:700;display:flex;align-items:center;gap:.5rem">
        <i class="fa-solid fa-pen" style="color:#6366f1"></i> Edit external link
      </div>
      <div style="padding:1.25rem;display:flex;flex-direction:column;gap:.85rem">
        <label style="font-size:.82rem;font-weight:600">Filename
          <input id="em-name" type="text" value="${escHtml(r.filename || '')}" style="width:100%;box-sizing:border-box;margin-top:.3rem;padding:.55rem .7rem" />
        </label>
        <label style="font-size:.82rem;font-weight:600">Destination URL
          <input id="em-url" type="url" value="${escHtml(r.external_url || '')}" style="width:100%;box-sizing:border-box;margin-top:.3rem;padding:.55rem .7rem;font-family:monospace;font-size:.82rem" />
        </label>
        <label style="font-size:.82rem;font-weight:600">Size <span style="font-weight:400;color:var(--muted)">(optional, e.g. 1.5 GB)</span>
          <input id="em-size" type="text" value="${escHtml(sizeVal)}" placeholder="1.5 GB" style="width:100%;box-sizing:border-box;margin-top:.3rem;padding:.55rem .7rem" />
        </label>
        <div id="em-err" style="color:#dc2626;font-size:.82rem;min-height:1rem"></div>
      </div>
      <div style="padding:1rem 1.25rem;border-top:1px solid var(--border);display:flex;gap:.6rem;justify-content:flex-end">
        <button class="btn-sm" id="em-cancel">Cancel</button>
        <button class="btn-primary" id="em-save"><i class="fa-solid fa-floppy-disk"></i> Save</button>
      </div>
    </div>`;
  document.body.appendChild(ov);
  const close = () => ov.remove();
  ov.addEventListener('click', e => { if (e.target === ov) close(); });
  ov.querySelector('#em-cancel').addEventListener('click', close);
  ov.querySelector('#em-save').addEventListener('click', async () => {
    const err = ov.querySelector('#em-err');
    const name = ov.querySelector('#em-name').value.trim();
    const url  = ov.querySelector('#em-url').value.trim();
    const sizeRaw = ov.querySelector('#em-size').value.trim();
    err.textContent = '';
    if (!name) { err.textContent = 'Filename is required.'; return; }
    if (!/^https?:\/\//i.test(url)) { err.textContent = 'Enter a valid http(s) URL.'; return; }
    const fileSize = extParseSize(sizeRaw);
    if (Number.isNaN(fileSize)) { err.textContent = 'Size must look like "1.5 GB" or "700 MB".'; return; }
    const btn = ov.querySelector('#em-save'); btn.disabled = true;
    try {
      await apiFetch('POST', `/api/external-links/${r.id}`, { filename: name, url, file_size: fileSize === null ? 0 : fileSize });
      close();
      loadExtLinksPage();
    } catch (e) { err.textContent = (e && e.message) || 'Failed to save.'; btn.disabled = false; }
  });
}

// ── Browser Extension ──────────────────────────────────────────────────────────
let _extData = null, _extWiredPage = false, _extChart = null;

async function loadExtensionPage() {
  if (!_extWiredPage) {
    _extWiredPage = true;
    document.getElementById('ext-refresh').addEventListener('click', loadExtensionPage);
    document.getElementById('ext-toggle').addEventListener('click', async () => {
      if (!_extData) return;
      const next = !_extData.enabled;
      if (!next && !confirm('Disable the extension for ALL installed users? They will stop being able to use it.')) return;
      try { await apiFetch('POST', '/api/admin/extension', { enabled: next }); loadExtensionPage(); }
      catch (e) { alert('Failed: ' + (e.message || '')); }
    });
    document.getElementById('ext-save').addEventListener('click', async () => {
      const msg = document.getElementById('ext-save-msg');
      try {
        await apiFetch('POST', '/api/admin/extension', {
          version: document.getElementById('ext-ver').value.trim(),
          min_version: document.getElementById('ext-minver').value.trim(),
          message: document.getElementById('ext-msg').value.trim(),
        });
        msg.style.color = 'var(--success)'; msg.textContent = 'Saved.';
        setTimeout(() => { msg.textContent = ''; }, 1800);
      } catch (e) { msg.style.color = '#dc2626'; msg.textContent = e.message || 'Failed.'; }
    });
  }
  let d;
  try { d = await apiFetch('GET', '/api/admin/extension'); }
  catch (e) {
    const il = document.getElementById('ext-installs');
    if (il) il.innerHTML = dlEmpty('Failed to load extension data.');
    return;
  }
  _extData = d;
  const g = id => document.getElementById(id);

  g('ext-state').textContent = d.enabled ? 'Enabled — working for all users' : 'Disabled — paused for all users';
  g('ext-dot').style.background = d.enabled ? '#10b981' : '#dc2626';
  g('ext-toggle').innerHTML = d.enabled
    ? '<i class="fa-solid fa-power-off"></i> Disable'
    : '<i class="fa-solid fa-power-off"></i> Enable';
  g('ext-toggle').className = d.enabled ? 'btn-danger' : 'btn-primary';
  g('ext-dl').textContent = (d.total_downloads || 0).toLocaleString();
  g('ext-active').textContent = (d.active_installs || 0).toLocaleString();
  g('ext-dormant').textContent = (d.dormant_installs || 0).toLocaleString();
  g('ext-uninstalled').textContent = (d.uninstalled_installs || 0).toLocaleString();
  g('ext-ver').value = d.version || '';
  g('ext-minver').value = d.min_version || '';
  g('ext-msg').value = d.message || '';
  g('ext-url').textContent = location.origin + '/ext';
  g('ext-dl-link').href = '/ext';

  // Downloads chart
  const pm = d.downloads_per_day || [];
  const ctx = g('ext-chart').getContext('2d');
  if (_extChart) { _extChart.destroy(); _extChart = null; }
  _extChart = new Chart(ctx, {
    type: 'bar',
    data: { labels: pm.map(x => x.date), datasets: [{ data: pm.map(x => x.count), backgroundColor: '#6366f1', borderRadius: 3 }] },
    options: { responsive: true, plugins: { legend: { display: false } },
      scales: { y: { beginAtZero: true, ticks: { precision: 0 } }, x: { grid: { display: false }, ticks: { maxTicksLimit: 7 } } } },
  });

  extCountryList('ext-dl-countries', d.downloads_by_country);
  extCountryList('ext-inst-countries', d.installs_by_country);
  extInstallsList(d.installs || []);
}

function extInstallsList(rows) {
  const el = document.getElementById('ext-installs');
  if (!rows.length) { el.innerHTML = dlEmpty('No installs recorded yet.'); return; }
  const BADGE = {
    active:      '<span style="color:var(--success);font-weight:600"><i class="fa-solid fa-circle" style="font-size:.55rem;vertical-align:middle"></i> Active</span>',
    dormant:     '<span style="color:var(--warning,#d97706);font-weight:600"><i class="fa-solid fa-circle" style="font-size:.55rem;vertical-align:middle"></i> Dormant</span>',
    uninstalled: '<span style="color:#dc2626;font-weight:600"><i class="fa-solid fa-circle" style="font-size:.55rem;vertical-align:middle"></i> Uninstalled</span>',
  };
  const ago = iso => {
    if (!iso) return '—';
    const s = Math.max(0, (Date.now() - new Date(iso).getTime()) / 1000);
    if (s < 3600) return Math.round(s / 60) + 'm ago';
    if (s < 86400) return Math.round(s / 3600) + 'h ago';
    return Math.round(s / 86400) + 'd ago';
  };
  el.innerHTML = rows.map(r => `
    <div style="display:flex;gap:1rem;align-items:center;padding:.6rem 1rem;border-bottom:1px solid var(--border);flex-wrap:wrap">
      <span class="dl-flag">${countryFlag(r.country_code)}</span>
      <span style="font-family:monospace;font-size:.8rem;color:var(--muted);min-width:70px">#${escHtml(r.id)}</span>
      <span style="flex:1;min-width:120px;font-size:.84rem">${escHtml(r.country || 'Unknown')}</span>
      <span style="font-size:.78rem;color:var(--muted);min-width:56px">v${escHtml(r.version || '?')}</span>
      <span style="font-size:.78rem;color:var(--muted);min-width:72px">${ago(r.last_seen)}</span>
      <span style="min-width:96px;text-align:right;font-size:.82rem">${BADGE[r.status] || r.status}</span>
    </div>`).join('');
}

function extCountryList(elId, rows) {
  const el = document.getElementById(elId);
  rows = rows || [];
  if (!rows.length) { el.innerHTML = dlEmpty('No data yet.'); return; }
  const max = rows[0].count || 1;
  el.innerHTML = rows.map(c => `
    <div class="dl-row">
      <span class="dl-flag">${countryFlag(c.country_code)}</span>
      <span class="dl-row-label">${escHtml(c.country || 'Unknown')}</span>
      <div class="dl-bar-wrap"><div class="dl-bar" style="width:${Math.round(c.count / max * 100)}%"></div></div>
      <span class="dl-row-count">${c.count.toLocaleString()}</span>
    </div>`).join('');
}

// ── Storage Providers ─────────────────────────────────────────────────────────

function providerMeta(endpointUrl) {
  const u = (endpointUrl || '').toLowerCase();
  if (u.includes('backblazeb2'))          return { label: 'Backblaze B2',  icon: 'fa-database',  color: '#f59e0b' };
  if (u.includes('r2.cloudflarestorage')) return { label: 'Cloudflare R2', icon: 'fa-cloud',     color: '#f97316' };
  if (u.includes('wasabisys'))            return { label: 'Wasabi',        icon: 'fa-droplet',   color: '#16a34a' };
  if (u.includes('amazonaws'))            return { label: 'Amazon S3',     icon: 'fa-server',    color: '#f59e0b' };
  if (u.includes('bunnycdn') || u.includes('b-cdn.net')) return { label: 'Bunny CDN', icon: 'fa-bolt', color: '#8b5cf6' };
  return { label: 'Custom S3', icon: 'fa-server', color: '#64748b' };
}

// ── Storage cleanup ───────────────────────────────────────────────────────────

let _clFiles = [];
let _clSelected = new Set();
let _clInit = false;

function initCleanupPage() {
  if (_clInit) return;
  _clInit = true;
  document.getElementById('cl-refresh').addEventListener('click', loadCleanupPage);
  document.getElementById('cl-delete').addEventListener('click', confirmCleanupDelete);
}

async function loadCleanupPage() {
  initCleanupPage();
  const list = document.getElementById('cl-list');
  const msg  = document.getElementById('cl-msg');
  msg.textContent = '';
  list.innerHTML = '<p style="padding:1.5rem;color:var(--muted);font-size:.875rem;text-align:center"><i class="fa-solid fa-spinner fa-spin"></i> Scanning…</p>';
  _clSelected.clear();
  _updateClDeleteBtn();

  const days   = document.getElementById('cl-days').value;
  const maxDlRaw = document.getElementById('cl-max-dl').value;
  const maxDl  = maxDlRaw === 'any' ? 1000000000 : maxDlRaw;
  let data;
  try {
    data = await apiFetch('GET', `/api/admin/cleanup/candidates?days=${days}&max_downloads=${maxDl}`);
  } catch (e) {
    list.innerHTML = `<p style="padding:1.5rem;color:var(--danger);text-align:center">${escHtml(e.message)}</p>`;
    return;
  }

  _clFiles = data.files || [];
  document.getElementById('cl-total-size').textContent     = formatBytes(data.library_bytes);
  document.getElementById('cl-reclaim-size').textContent   = formatBytes(data.candidate_bytes);
  document.getElementById('cl-candidate-count').textContent = data.candidate_files.toLocaleString();

  if (!_clFiles.length) {
    list.innerHTML = '<p style="padding:1.5rem;color:var(--muted);font-size:.875rem;text-align:center">No files match these filters. Nothing to clean up.</p>';
    return;
  }

  const cappedNote = data.candidate_files > data.shown
    ? `<div style="padding:.6rem 1.25rem;font-size:.78rem;color:var(--muted);background:var(--bg)">Showing the ${data.shown} largest of ${data.candidate_files.toLocaleString()} matching files (biggest space savings first).</div>`
    : '';

  list.innerHTML = `
    ${cappedNote}
    <table class="files-table">
      <thead><tr>
        <th style="width:34px"><input type="checkbox" id="cl-check-all" title="Select all shown"></th>
        <th>File</th><th>Size</th><th>Downloads</th><th>Age</th><th>Uploaded by</th>
      </tr></thead>
      <tbody id="cl-tbody"></tbody>
    </table>`;

  const tbody = document.getElementById('cl-tbody');
  tbody.innerHTML = _clFiles.map(f => `
    <tr data-id="${f.id}">
      <td><input type="checkbox" class="cl-check" data-id="${f.id}"></td>
      <td><span class="tf-icon">${fileIcon(f.filename)}</span><span class="tf-name">${escHtml(f.filename)}</span></td>
      <td>${formatBytes(f.file_size)}</td>
      <td>${f.downloads}</td>
      <td>${f.age_days == null ? '—' : f.age_days + 'd'}</td>
      <td>${f.uploaded_by ? escHtml(f.uploaded_by) : '<span style="color:var(--muted)">—</span>'}</td>
    </tr>`).join('');

  tbody.querySelectorAll('.cl-check').forEach(cb => {
    cb.addEventListener('change', () => {
      if (cb.checked) _clSelected.add(cb.dataset.id); else _clSelected.delete(cb.dataset.id);
      _updateClDeleteBtn();
    });
  });
  document.getElementById('cl-check-all').addEventListener('change', e => {
    tbody.querySelectorAll('.cl-check').forEach(cb => {
      cb.checked = e.target.checked;
      if (cb.checked) _clSelected.add(cb.dataset.id); else _clSelected.delete(cb.dataset.id);
    });
    _updateClDeleteBtn();
  });
}

function _updateClDeleteBtn() {
  const btn = document.getElementById('cl-delete');
  const n = _clSelected.size;
  const bytes = _clFiles.filter(f => _clSelected.has(f.id)).reduce((s, f) => s + (f.file_size || 0), 0);
  btn.disabled = n === 0;
  btn.innerHTML = n
    ? `<i class="fa-solid fa-trash-can"></i> Delete ${n} file${n !== 1 ? 's' : ''} (${formatBytes(bytes)})`
    : '<i class="fa-solid fa-trash-can"></i> Delete Selected';
}

async function confirmCleanupDelete() {
  const ids = [..._clSelected];
  if (!ids.length) return;
  const bytes = _clFiles.filter(f => _clSelected.has(f.id)).reduce((s, f) => s + (f.file_size || 0), 0);
  const redirectUrl = document.getElementById('cl-redirect-url').value.trim();

  if (redirectUrl && !/^https?:\/\//i.test(redirectUrl)) {
    const msg = document.getElementById('cl-msg');
    msg.style.color = 'var(--danger)';
    msg.textContent = 'Redirect URL must start with http:// or https://';
    return;
  }

  const tail = redirectUrl
    ? `\n\nStorage is freed, but each file's share link will REDIRECT to:\n${redirectUrl}`
    : "\n\nStorage is freed. Each file's share link stays alive showing a \"max downloads reached — visit tomorrow\" notice.";
  if (!confirm(`Delete ${ids.length} file(s) and free ${formatBytes(bytes)}?${tail}`)) return;

  const btn = document.getElementById('cl-delete');
  const msg = document.getElementById('cl-msg');
  btn.disabled = true;
  btn.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> Deleting…';
  try {
    const res = await apiFetch('POST', '/api/admin/cleanup/delete',
      { file_ids: ids, redirect_url: redirectUrl || null });
    msg.style.color = 'var(--success, #059669)';
    msg.textContent = res.redirected
      ? `Removed ${res.deleted} file(s) — freed ${formatBytes(res.freed_bytes)}. Their share links now redirect to your URL.`
      : `Removed ${res.deleted} file(s) — freed ${formatBytes(res.freed_bytes)}. Their share links now show the "max downloads reached" notice.`;
    await loadCleanupPage();
    loadDashboard();
  } catch (e) {
    msg.style.color = 'var(--danger)';
    msg.textContent = e.message;
    btn.disabled = false;
    _updateClDeleteBtn();
  }
}

// ── Upload pause control ──────────────────────────────────────────────────────

let uploadsPaused = false;

function _applyUploadPausedUI() {
  const banner   = document.getElementById('uploads-paused-banner');
  const dropZone = document.getElementById('drop-zone');
  const importBtn = document.getElementById('import-btn');
  const fileInput = document.getElementById('file-input');
  // Admins are exempt — they can still upload while paused for members
  const blocked = uploadsPaused && userRole !== 'admin';

  if (banner) {
    if (uploadsPaused) {
      banner.style.display = 'flex';
      document.getElementById('uploads-paused-text').textContent = (userRole === 'admin')
        ? 'Uploads are paused for members. As an admin you can still upload.'
        : 'Uploads are temporarily paused by the administrator. Please try again later.';
    } else {
      banner.style.display = 'none';
    }
  }
  if (dropZone) {
    dropZone.style.opacity = blocked ? '.5' : '';
    dropZone.style.pointerEvents = blocked ? 'none' : '';
  }
  if (importBtn) importBtn.disabled = blocked;
  if (fileInput) fileInput.disabled = blocked;
}

function _applyUploadAdminControl() {
  const card = document.getElementById('uploads-admin-control');
  if (!card) return;
  card.style.display = userRole === 'admin' ? '' : 'none';
  if (userRole !== 'admin') return;
  const desc = document.getElementById('uploads-control-desc');
  const btn  = document.getElementById('uploads-toggle-btn');
  if (uploadsPaused) {
    desc.innerHTML = '<span style="color:#dc2626;font-weight:600">Uploads are PAUSED</span> — members cannot upload or import from URL.';
    btn.className = 'btn-primary';
    btn.innerHTML = '<i class="fa-solid fa-play"></i> Resume Uploads';
  } else {
    desc.textContent = 'Uploads and URL imports are currently enabled for all members.';
    btn.className = 'btn-danger';
    btn.innerHTML = '<i class="fa-solid fa-pause"></i> Pause All Uploads';
  }
}

async function refreshUploadControls() {
  try {
    const s = await apiFetch('GET', '/api/settings');
    uploadsPaused = !!s.uploads_paused;
  } catch {}
  _applyUploadAdminControl();
  _applyUploadPausedUI();
}

async function toggleUploadsPaused() {
  const btn = document.getElementById('uploads-toggle-btn');
  const next = !uploadsPaused;
  if (next && !confirm('Pause all uploads and URL imports for members?\n\nIn-progress uploads will finish, but no new ones can start until you resume.')) return;
  btn.disabled = true;
  try {
    await apiFetch('POST', '/api/admin/settings', { uploads_paused: next });
    uploadsPaused = next;
    _applyUploadAdminControl();
    _applyUploadPausedUI();
  } catch (e) {
    alert('Failed: ' + e.message);
  } finally {
    btn.disabled = false;
  }
}

async function loadMaxSizeSetting() {
  try {
    const s = await apiFetch('GET', '/api/settings');
    if (s.max_file_size_gb) {
      maxUploadBytes = s.max_file_size_gb * 1073741824;
      const input = document.getElementById('max-size-input');
      if (input) input.value = s.max_file_size_gb;
    }
  } catch {}
}

function initMaxSizeForm() {
  const input = document.getElementById('max-size-input');
  const msg   = document.getElementById('max-size-msg');
  if (!input) return;

  document.getElementById('max-size-save').addEventListener('click', async () => {
    const v = parseFloat(input.value);
    msg.textContent = '';
    if (!v || v <= 0) { msg.textContent = 'Enter a size in GB.'; msg.style.color = 'var(--danger)'; return; }
    try {
      await apiFetch('POST', '/api/admin/settings', { max_file_size_gb: v });
      maxUploadBytes = v * 1073741824;
      msg.textContent = `Saved — limit is now ${v} GB.`;
      msg.style.color = 'var(--success, #059669)';
    } catch (e) {
      msg.textContent = e.message; msg.style.color = 'var(--danger)';
    }
  });

  document.getElementById('max-size-clear').addEventListener('click', async () => {
    msg.textContent = '';
    try {
      await apiFetch('POST', '/api/admin/settings', { max_file_size_gb: null });
      input.value = '';
      await loadMaxSizeSetting();
      msg.textContent = 'Reverted to the server default.';
      msg.style.color = 'var(--success, #059669)';
    } catch (e) {
      msg.textContent = e.message; msg.style.color = 'var(--danger)';
    }
  });
}

let _reclaimInit = false;
function initReclaimBtn() {
  if (_reclaimInit) return;
  const btn = document.getElementById('reclaim-btn');
  if (!btn) return;
  _reclaimInit = true;
  btn.addEventListener('click', async () => {
    const msg = document.getElementById('reclaim-msg');
    if (!confirm('Re-run storage deletion for all already-removed files?\n\nSafe to run anytime — it only deletes objects for files already gone from the app.')) return;
    btn.disabled = true;
    let purged = 0, failed = 0, lastErrors = [];
    try {
      // Loop in batches until nothing remains
      for (let i = 0; i < 1000; i++) {
        btn.innerHTML = `<i class="fa-solid fa-spinner fa-spin"></i> Reclaiming… (${purged} done)`;
        const res = await apiFetch('POST', '/api/admin/storage/reclaim?limit=1000');
        purged += res.purged;
        failed += res.failed;
        if (res.errors && res.errors.length) lastErrors = res.errors;
        if (res.remaining === 0 || (res.purged === 0 && res.failed === 0)) break;
        if (res.purged === 0 && res.failed > 0) break; // all failing — stop looping
      }
      msg.style.color = failed ? 'var(--danger)' : 'var(--success, #059669)';
      msg.innerHTML = failed
        ? `Purged ${purged}, but ${failed} FAILED. Likely your R2 API token is read-only — recreate it as “Object Read &amp; Write”. Error: ${escHtml(lastErrors[0] || '')}`
        : `Done — re-deleted ${purged} object(s) from storage. Bucket size may still take up to a day to update on your provider's dashboard.`;
    } catch (e) {
      msg.style.color = 'var(--danger)';
      msg.textContent = e.message;
    } finally {
      btn.disabled = false;
      btn.innerHTML = '<i class="fa-solid fa-recycle"></i> Verify & Reclaim Storage';
    }
  });
}

async function loadStoragePage() {
  loadBandwidthStats();
  loadMaxSizeSetting();
  initReclaimBtn();
  const list = document.getElementById('storage-list');
  try {
    const providers = await apiFetch('GET', '/api/admin/storage');
    if (!providers.length) {
      list.innerHTML = `<div class="sp-empty"><i class="fa-solid fa-database"></i><p>No storage providers added yet.</p><p class="sp-empty-sub">Add one above — all new uploads will use the default provider. Existing files using environment variables continue to work.</p></div>`;
      return;
    }
    list.innerHTML = '';
    // Populate fallback provider dropdown (exclude the provider being edited)
  const sel = document.getElementById('sp-fallback-provider');
  const currentEdit = document.getElementById('storage-edit-id').value;
  sel.innerHTML = '<option value="">— None —</option>';
  providers.forEach(p => {
    if (p.id !== currentEdit) {
      const opt = document.createElement('option');
      opt.value = p.id;
      opt.textContent = p.name;
      sel.appendChild(opt);
    }
  });

  providers.forEach(p => list.appendChild(buildProviderCard(p)));
  } catch (e) {
    list.innerHTML = `<p style="color:var(--danger);padding:1rem">Failed: ${e.message}</p>`;
  }
}

function buildProviderCard(p) {
  const meta = providerMeta(p.endpoint_url);
  const card = document.createElement('div');
  card.className = 'sp-card';
  card.innerHTML = `
    <div class="sp-card-header">
      <div class="sp-icon" style="color:${meta.color};background:${meta.color}18">
        <i class="fa-solid ${meta.icon}"></i>
      </div>
      <div class="sp-info">
        <div class="sp-name">${p.name}
          ${p.is_default ? '<span class="sp-badge sp-default-badge"><i class="fa-solid fa-star"></i> Default</span>' : ''}
          ${!p.active ? '<span class="sp-badge sp-inactive-badge">Inactive</span>' : ''}
        </div>
        <div class="sp-detail"><i class="fa-solid fa-link"></i> ${p.endpoint_url}</div>
        <div class="sp-detail"><i class="fa-solid fa-box-archive"></i> ${p.bucket_name} · <span class="sp-type">${meta.label}</span> · <strong>${p.file_count || 0}</strong> files${p.fallback_provider_id ? ' · <i class="fa-solid fa-arrow-right" style="color:var(--muted)"></i> <span style="color:var(--muted);font-size:.78rem">fallback set</span>' : ''}</div>
        ${p.bandwidth_cap_gb ? `
        <div class="sp-bw-wrap">
          <div class="sp-bw-bar-bg"><div class="sp-bw-bar${p.cap_exceeded ? ' sp-bw-exceeded' : ''}" style="width:${Math.min(100, p.bandwidth_pct || 0)}%"></div></div>
          <span class="sp-bw-label ${p.cap_exceeded ? 'sp-bw-exceeded-txt' : ''}">
            ${p.cap_exceeded
              ? `<i class="fa-solid fa-triangle-exclamation"></i> Cap exceeded — routing via fallback CDN`
              : `${p.bandwidth_used_gb} GB / ${p.bandwidth_cap_gb} GB used this month`}
          </span>
        </div>` : ''}
      </div>
    </div>
    <div class="sp-actions">
      <button class="sp-btn sp-btn-test"><i class="fa-solid fa-plug-circle-check"></i> Test</button>
      ${!p.is_default ? `<button class="sp-btn sp-btn-default"><i class="fa-solid fa-star"></i> Set Default</button>` : ''}
      <button class="sp-btn sp-btn-edit"><i class="fa-solid fa-pen"></i> Edit</button>
      <button class="sp-btn sp-btn-delete"><i class="fa-solid fa-trash"></i> Delete</button>
    </div>`;

  card.querySelector('.sp-btn-test').addEventListener('click', async btn => {
    const b = card.querySelector('.sp-btn-test');
    b.disabled = true; b.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> Testing…';
    try {
      const res = await apiFetch('POST', `/api/admin/storage/${p.id}/test`);
      b.innerHTML = res.ok
        ? '<i class="fa-solid fa-circle-check"></i> Connected!'
        : `<i class="fa-solid fa-circle-xmark"></i> Failed`;
      b.style.color = res.ok ? 'var(--success)' : 'var(--danger)';
      if (!res.ok) alert('Connection failed: ' + res.error);
    } catch (e) { b.innerHTML = '<i class="fa-solid fa-circle-xmark"></i> Error'; }
    setTimeout(() => { b.disabled = false; b.style.color = ''; b.innerHTML = '<i class="fa-solid fa-plug-circle-check"></i> Test'; }, 3000);
  });

  card.querySelector('.sp-btn-edit').addEventListener('click', () => fillEditForm(p));

  if (!p.is_default) {
    card.querySelector('.sp-btn-default').addEventListener('click', async () => {
      await apiFetch('POST', `/api/admin/storage/${p.id}/set-default`);
      loadStoragePage();
    });
  }

  card.querySelector('.sp-btn-delete').addEventListener('click', async () => {
    if (!confirm(`Delete "${p.name}"? This cannot be undone.`)) return;
    try {
      await apiFetch('DELETE', `/api/admin/storage/${p.id}`);
      loadStoragePage();
    } catch (e) { alert(e.message); }
  });

  return card;
}

function fillEditForm(p) {
  document.getElementById('storage-edit-id').value   = p.id;
  document.getElementById('sp-name').value           = p.name;
  document.getElementById('sp-endpoint').value       = p.endpoint_url;
  document.getElementById('sp-key-id').value         = p.key_id;
  document.getElementById('sp-app-key').value        = p.application_key;
  document.getElementById('sp-bucket').value         = p.bucket_name;
  document.getElementById('sp-public-url').value     = p.public_base_url || '';
  document.getElementById('sp-bw-cap').value              = p.bandwidth_cap_gb || '';
  document.getElementById('sp-fallback-provider').value   = p.fallback_provider_id || '';
  document.getElementById('sp-default').checked      = !!p.is_default;
  document.getElementById('storage-form-title').textContent = 'Edit Storage Provider';
  document.getElementById('storage-submit-btn').innerHTML   = '<i class="fa-solid fa-floppy-disk"></i> Save Changes';
  document.getElementById('storage-cancel-btn').style.display = '';
  document.getElementById('sp-name').scrollIntoView({ behavior: 'smooth', block: 'center' });
}

function initStorageForm() {
  const form    = document.getElementById('storage-form');
  const msgEl   = document.getElementById('storage-form-msg');
  const cancelBtn = document.getElementById('storage-cancel-btn');

  cancelBtn.addEventListener('click', () => {
    form.reset();
    document.getElementById('storage-edit-id').value = '';
    document.getElementById('storage-form-title').textContent = 'Add Storage Provider';
    document.getElementById('storage-submit-btn').innerHTML = '<i class="fa-solid fa-plus"></i> Add Provider';
    cancelBtn.style.display = 'none';
    msgEl.textContent = '';
  });

  form.addEventListener('submit', async e => {
    e.preventDefault();
    msgEl.textContent = '';
    const editId = document.getElementById('storage-edit-id').value;
    const body = {
      name:            document.getElementById('sp-name').value.trim(),
      endpoint_url:    document.getElementById('sp-endpoint').value.trim(),
      key_id:          document.getElementById('sp-key-id').value.trim(),
      application_key: document.getElementById('sp-app-key').value.trim(),
      bucket_name:     document.getElementById('sp-bucket').value.trim(),
      public_base_url:   document.getElementById('sp-public-url').value.trim() || null,
      bandwidth_cap_gb:     parseFloat(document.getElementById('sp-bw-cap').value) || null,
      fallback_provider_id: document.getElementById('sp-fallback-provider').value || null,
      is_default:        document.getElementById('sp-default').checked ? 1 : 0,
      active: 1,
    };
    try {
      if (editId) {
        await apiFetch('PATCH', `/api/admin/storage/${editId}`, body);
        msgEl.style.color = 'var(--success)'; msgEl.textContent = 'Saved!';
      } else {
        await apiFetch('POST', '/api/admin/storage', body);
        msgEl.style.color = 'var(--success)'; msgEl.textContent = 'Provider added!';
      }
      form.reset();
      document.getElementById('storage-edit-id').value = '';
      document.getElementById('storage-form-title').textContent = 'Add Storage Provider';
      document.getElementById('storage-submit-btn').innerHTML = '<i class="fa-solid fa-plus"></i> Add Provider';
      cancelBtn.style.display = 'none';
      setTimeout(() => { msgEl.textContent = ''; }, 3000);
      loadStoragePage();
    } catch (err) {
      msgEl.style.color = 'var(--danger)'; msgEl.textContent = err.message;
    }
  });
}

// ── Download Redirect URL ─────────────────────────────────────────────────────

async function loadRedirectUrlSetting() {
  try {
    const s = await apiFetch('GET', '/api/settings');
    document.getElementById('download-hint-input').value   = s.download_hint   || '';
    document.getElementById('download-click-script-input').value = s.download_click_script || '';
    document.getElementById('ad-button-code-input').value  = s.ad_button_code  || '';
    document.getElementById('second-button-html-input').value = s.second_button_html || '';
    document.getElementById('download-bg-toggle').checked = (s.download_bg || 'beacon') !== 'off';
    document.getElementById('popup-script-input').value       = s.popup_script || '';
    document.getElementById('popup-direct-count-input').value = (s.popup_direct_count != null && s.popup_direct_count !== '') ? s.popup_direct_count : '2';
    document.getElementById('popup-script-count-input').value = (s.popup_script_count != null && s.popup_script_count !== '') ? s.popup_script_count : '1';
    document.getElementById('popup-geo-rules-input').value     = s.popup_geo_rules || '';
    document.getElementById('redirect-url-input').value    = s.redirect_url    || '';
    document.getElementById('popup-url-input').value       = s.popup_url       || '';
    document.getElementById('popup-android-input').value   = s.popup_url_android || '';
    document.getElementById('monetag-head-input').value    = s.monetag_head    || '';
    document.getElementById('monetag-banner-input').value  = s.monetag_banner  || '';
    document.getElementById('monetag-side-input').value    = s.monetag_side    || '';
  } catch {}
}

async function saveSetting(field, value, msgId, inputId) {
  const msg = document.getElementById(msgId);
  msg.textContent = '';
  // Always send all fields together so saving one never clears the others
  const body = {
    download_hint:  document.getElementById('download-hint-input').value.trim()  || null,
    download_click_script: document.getElementById('download-click-script-input').value.trim() || null,
    ad_button_code: document.getElementById('ad-button-code-input').value.trim() || null,
    second_button_html: document.getElementById('second-button-html-input').value.trim() || null,
    redirect_url:   document.getElementById('redirect-url-input').value.trim()   || null,
    popup_url:      document.getElementById('popup-url-input').value.trim()       || null,
    popup_url_android: document.getElementById('popup-android-input').value.trim() || null,
    monetag_head:   document.getElementById('monetag-head-input').value.trim()   || null,
    monetag_banner: document.getElementById('monetag-banner-input').value.trim() || null,
    monetag_side:   document.getElementById('monetag-side-input').value.trim()   || null,
    popup_script:        document.getElementById('popup-script-input').value.trim()       || null,
    popup_direct_count:  document.getElementById('popup-direct-count-input').value.trim() || null,
    popup_script_count:  document.getElementById('popup-script-count-input').value.trim() || null,
    popup_geo_rules:     document.getElementById('popup-geo-rules-input').value.trim()     || null,
    [field]:        value || null,
  };
  try {
    await apiFetch('POST', '/api/admin/settings', body);
    msg.style.color = 'var(--success)';
    msg.textContent = value ? 'Saved!' : 'Cleared.';
    document.getElementById(inputId).value = value || '';
    setTimeout(() => { msg.textContent = ''; }, 3000);
  } catch (e) {
    msg.style.color = 'var(--danger)';
    msg.textContent = e.message;
  }
}

function initRedirectUrlForm() {
  // Download hint
  document.getElementById('download-hint-save').addEventListener('click', () => {
    saveSetting('download_hint', document.getElementById('download-hint-input').value.trim(), 'download-hint-msg', 'download-hint-input');
  });
  document.getElementById('download-hint-clear').addEventListener('click', () => {
    saveSetting('download_hint', '', 'download-hint-msg', 'download-hint-input');
  });
  document.getElementById('download-hint-input').addEventListener('keydown', e => {
    if (e.key === 'Enter') document.getElementById('download-hint-save').click();
  });

  // Redirect URL
  document.getElementById('redirect-url-save').addEventListener('click', () => {
    saveSetting('redirect_url', document.getElementById('redirect-url-input').value.trim(), 'redirect-url-msg', 'redirect-url-input');
  });
  document.getElementById('redirect-url-clear').addEventListener('click', () => {
    saveSetting('redirect_url', '', 'redirect-url-msg', 'redirect-url-input');
  });
  document.getElementById('redirect-url-input').addEventListener('keydown', e => {
    if (e.key === 'Enter') document.getElementById('redirect-url-save').click();
  });

  // Popup URL
  document.getElementById('popup-url-save').addEventListener('click', () => {
    saveSetting('popup_url', document.getElementById('popup-url-input').value.trim(), 'popup-url-msg', 'popup-url-input');
  });
  document.getElementById('popup-url-clear').addEventListener('click', () => {
    saveSetting('popup_url', '', 'popup-url-msg', 'popup-url-input');
  });
  document.getElementById('popup-url-input').addEventListener('keydown', e => {
    if (e.key === 'Enter') document.getElementById('popup-url-save').click();
  });

  // Pop-up URL — Android only
  document.getElementById('popup-android-save').addEventListener('click', () => {
    saveSetting('popup_url_android', document.getElementById('popup-android-input').value.trim(), 'popup-android-msg', 'popup-android-input');
  });
  document.getElementById('popup-android-clear').addEventListener('click', () => {
    saveSetting('popup_url_android', '', 'popup-android-msg', 'popup-android-input');
  });
  document.getElementById('popup-android-input').addEventListener('keydown', e => {
    if (e.key === 'Enter') document.getElementById('popup-android-save').click();
  });

  // Download button first-click script
  document.getElementById('download-click-script-save').addEventListener('click', () => {
    saveSetting('download_click_script', document.getElementById('download-click-script-input').value.trim(), 'download-click-script-msg', 'download-click-script-input');
  });
  document.getElementById('download-click-script-clear').addEventListener('click', () => {
    saveSetting('download_click_script', '', 'download-click-script-msg', 'download-click-script-input');
  });

  // Ad download button
  document.getElementById('ad-button-code-save').addEventListener('click', () => {
    saveSetting('ad_button_code', document.getElementById('ad-button-code-input').value.trim(), 'ad-button-code-msg', 'ad-button-code-input');
  });
  document.getElementById('ad-button-code-clear').addEventListener('click', () => {
    saveSetting('ad_button_code', '', 'ad-button-code-msg', 'ad-button-code-input');
  });

  // Second button below download (verbatim HTML + script)
  document.getElementById('second-button-html-save').addEventListener('click', () => {
    saveSetting('second_button_html', document.getElementById('second-button-html-input').value.trim(), 'second-button-html-msg', 'second-button-html-input');
  });
  document.getElementById('second-button-html-clear').addEventListener('click', () => {
    saveSetting('second_button_html', '', 'second-button-html-msg', 'second-button-html-input');
  });

  // Download page background toggle (beacon pattern on/off)
  document.getElementById('download-bg-toggle').addEventListener('change', (e) => {
    saveSetting('download_bg', e.target.checked ? 'beacon' : 'off', 'download-bg-msg', 'download-bg-toggle');
  });

  // Pop-up rotation (script ad + direct/script cycle counts)
  document.getElementById('popup-rotation-save').addEventListener('click', () => {
    saveSetting('popup_script', document.getElementById('popup-script-input').value.trim(), 'popup-rotation-msg', 'popup-script-input');
  });

  // Pop-up geo-locked direct links
  document.getElementById('popup-geo-save').addEventListener('click', () => {
    saveSetting('popup_geo_rules', document.getElementById('popup-geo-rules-input').value.trim(), 'popup-geo-msg', 'popup-geo-rules-input');
  });
  document.getElementById('popup-geo-clear').addEventListener('click', () => {
    saveSetting('popup_geo_rules', '', 'popup-geo-msg', 'popup-geo-rules-input');
  });

  // Monetag head script
  document.getElementById('monetag-head-save').addEventListener('click', () => {
    saveSetting('monetag_head', document.getElementById('monetag-head-input').value.trim(), 'monetag-head-msg', 'monetag-head-input');
  });
  document.getElementById('monetag-head-clear').addEventListener('click', () => {
    saveSetting('monetag_head', '', 'monetag-head-msg', 'monetag-head-input');
  });

  // Monetag banner script
  document.getElementById('monetag-banner-save').addEventListener('click', () => {
    saveSetting('monetag_banner', document.getElementById('monetag-banner-input').value.trim(), 'monetag-banner-msg', 'monetag-banner-input');
  });
  document.getElementById('monetag-banner-clear').addEventListener('click', () => {
    saveSetting('monetag_banner', '', 'monetag-banner-msg', 'monetag-banner-input');
  });

  // Monetag side script
  document.getElementById('monetag-side-save').addEventListener('click', () => {
    saveSetting('monetag_side', document.getElementById('monetag-side-input').value.trim(), 'monetag-side-msg', 'monetag-side-input');
  });
  document.getElementById('monetag-side-clear').addEventListener('click', () => {
    saveSetting('monetag_side', '', 'monetag-side-msg', 'monetag-side-input');
  });
}

// ── Ad Manager ────────────────────────────────────────────────────────────────

async function loadAdsPage() {
  loadRedirectUrlSetting();
  const list = document.getElementById('ad-list');
  try {
    const ads = await apiFetch('GET', '/api/admin/ads');
    if (!ads.length) {
      list.innerHTML = '<p style="padding:1.5rem;color:var(--muted);font-size:.875rem;text-align:center">No ads yet. Add one above.</p>';
      return;
    }
    list.innerHTML = '';
    const table = document.createElement('table');
    table.className = 'files-table';
    table.innerHTML = `
      <thead>
        <tr><th>Type</th><th>Label</th><th>Link</th><th>Order</th><th>Status</th><th>Actions</th></tr>
      </thead>
      <tbody></tbody>`;
    list.appendChild(table);
    const tbody = table.querySelector('tbody');

    ads.forEach(ad => {
      const tr = document.createElement('tr');
      tr.innerHTML = `
        <td><span class="ad-type-badge ad-type-${ad.type}">${ad.type}</span></td>
        <td class="tf-name" style="max-width:180px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap" title="${escHtml(ad.label)}">${escHtml(ad.label)}</td>
        <td style="max-width:180px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${
          ad.type === 'script'
            ? '<span style="color:var(--muted)"><i class="fa-solid fa-code"></i> custom script</span>'
            : `<a href="${escHtml(ad.link_url)}" target="_blank" rel="noopener" style="color:var(--primary)">${escHtml(ad.link_url)}</a>`
        }</td>
        <td>${ad.display_order}</td>
        <td><span class="ad-status ${ad.active ? 'ad-on' : 'ad-off'}">${ad.active ? 'Active' : 'Paused'}</span></td>
        <td class="tf-actions">
          <button class="btn-share toggle-btn">${ad.active ? 'Pause' : 'Enable'}</button>
          <button class="btn-delete delete-btn">Delete</button>
        </td>`;

      tr.querySelector('.toggle-btn').addEventListener('click', async () => {
        try {
          await apiFetch('PATCH', `/api/admin/ads/${ad.id}`, { ...ad, active: ad.active ? 0 : 1 });
          loadAdsPage();
        } catch (e) { alert('Failed: ' + e.message); }
      });

      tr.querySelector('.delete-btn').addEventListener('click', async () => {
        if (!confirm(`Delete ad "${ad.label}"?`)) return;
        try {
          await apiFetch('DELETE', `/api/admin/ads/${ad.id}`);
          loadAdsPage();
        } catch (e) { alert('Failed: ' + e.message); }
      });

      tbody.appendChild(tr);
    });
  } catch (e) {
    list.innerHTML = `<p style="color:var(--danger);padding:1rem">Failed: ${e.message}</p>`;
  }
}

function initAdForm() {
  const form     = document.getElementById('ad-form');
  const typeEl   = document.getElementById('ad-type');
  const imageWrap = document.getElementById('ad-image-wrap');
  const msgEl    = document.getElementById('ad-form-msg');

  function applyAdType() {
    const t = typeEl.value;
    document.getElementById('ad-url-row').style.display    = t === 'script' ? 'none' : '';
    document.getElementById('ad-script-row').style.display = t === 'script' ? '' : 'none';
    imageWrap.style.opacity = t === 'banner' ? '1' : '0.4';
    document.getElementById('ad-label-note').textContent = t === 'script' ? '(internal name)' : '';
  }
  typeEl.addEventListener('change', applyAdType);
  applyAdType();

  form.addEventListener('submit', async e => {
    e.preventDefault();
    msgEl.textContent = '';
    const body = {
      type:          document.getElementById('ad-type').value,
      label:         document.getElementById('ad-label').value.trim(),
      image_url:     document.getElementById('ad-image-url').value.trim() || null,
      link_url:      document.getElementById('ad-link-url').value.trim(),
      script_code:   document.getElementById('ad-script-code').value.trim() || null,
      active:        document.getElementById('ad-active').checked ? 1 : 0,
      display_order: parseInt(document.getElementById('ad-order').value, 10) || 0,
    };
    try {
      await apiFetch('POST', '/api/admin/ads', body);
      form.reset();
      document.getElementById('ad-active').checked = true;
      msgEl.style.color = 'var(--success)';
      msgEl.textContent = 'Ad added!';
      setTimeout(() => { msgEl.textContent = ''; }, 3000);
      loadAdsPage();
    } catch (err) {
      msgEl.style.color = 'var(--danger)';
      msgEl.textContent = err.message;
    }
  });
}

// ── Team Key Management ───────────────────────────────────────────────────────

// ── Uploads by Member (today / yesterday) ─────────────────────────────────────

let _memberUploadData = null;
let _memberUploadDay  = 'today';

function _renderMemberUploadCounts() {
  const el = document.getElementById('member-upload-counts');
  if (!_memberUploadData) return;
  const rows = _memberUploadData[_memberUploadDay] || [];
  if (!rows.length) {
    el.innerHTML = '<p style="padding:1.5rem;color:var(--muted);font-size:.875rem;text-align:center">No uploads on this day.</p>';
    return;
  }
  const max = Math.max(...rows.map(r => r.count), 1);
  el.innerHTML = rows.map(r => {
    const w = r.count === 0 ? 0 : Math.max(4, Math.round((r.count / max) * 100));
    return `
    <div class="muc-row">
      <span class="muc-name"><i class="fa-solid fa-user muc-user-icon"></i> ${escHtml(r.name)}</span>
      <div class="muc-bar-track"><div class="muc-bar" style="width:${w}%"></div></div>
      <span class="muc-count${r.count === 0 ? ' muc-zero' : ''}">${r.count} file${r.count !== 1 ? 's' : ''}</span>
    </div>`;
  }).join('');
}

function switchMemberUploadDay(day) {
  _memberUploadDay = day;
  document.getElementById('muc-tab-today').classList.toggle('active', day === 'today');
  document.getElementById('muc-tab-yesterday').classList.toggle('active', day === 'yesterday');
  _renderMemberUploadCounts();
}

async function loadMemberUploadCounts() {
  const el = document.getElementById('member-upload-counts');
  try {
    _memberUploadData = await apiFetch('GET', '/api/admin/member-upload-counts');
    _renderMemberUploadCounts();
  } catch (e) {
    el.innerHTML = `<p style="padding:1.5rem;color:var(--danger);font-size:.875rem;text-align:center">${e.message}</p>`;
  }
}

async function loadTeamPage() {
  loadMemberUploadCounts();
  const el = document.getElementById('key-list');
  el.innerHTML = '<p style="padding:1.5rem;color:var(--muted);font-size:.875rem;text-align:center">Loading…</p>';
  let keys;
  try { keys = await apiFetch('GET', '/api/admin/keys'); }
  catch (e) { el.innerHTML = `<p style="padding:1.5rem;color:var(--danger);font-size:.875rem;text-align:center">${e.message}</p>`; return; }

  if (!keys.length) {
    el.innerHTML = '<p style="padding:1.5rem;color:var(--muted);font-size:.875rem;text-align:center">No team keys yet. Generate one above.</p>';
    return;
  }
  el.innerHTML = `
    <table class="files-table">
      <thead><tr>
        <th>Name</th><th>Access Level</th><th>Key</th><th>Status</th><th>Created</th><th>Actions</th>
      </tr></thead>
      <tbody>
        ${keys.map(k => `
          <tr>
            <td class="tf-name">${escHtml(k.name)}</td>
            <td>${k.role === 'admin'
              ? '<span class="team-role team-role-admin">Admin</span>'
              : '<span class="team-role team-role-member">Member</span>'}</td>
            <td><code class="team-key-masked">${escHtml(k.key)}</code></td>
            <td>${k.active
              ? '<span class="ad-on"><i class="fa-solid fa-circle-check"></i> Active</span>'
              : '<span class="ad-off"><i class="fa-solid fa-circle-xmark"></i> Revoked</span>'}</td>
            <td style="color:var(--muted);font-size:.8rem">${formatDate(k.created_at)}</td>
            <td><div class="tf-actions">
              <button class="btn-sm" onclick="regenerateTeamKey('${escHtml(k.id)}')">Regenerate</button>
              <button class="btn-sm ${k.active ? 'danger' : ''}" onclick="toggleTeamKey('${escHtml(k.id)}',${!k.active})">
                ${k.active ? 'Revoke' : 'Enable'}
              </button>
              <button class="btn-sm danger" onclick="deleteTeamKey('${escHtml(k.id)}')">Delete</button>
            </div></td>
          </tr>`).join('')}
      </tbody>
    </table>`;
}

async function toggleTeamKey(id, active) {
  try { await apiFetch('PATCH', `/api/admin/keys/${id}`, { active }); loadTeamPage(); }
  catch (e) { alert(e.message); }
}

async function regenerateTeamKey(id) {
  if (!confirm('Regenerate this key? The old key stops working immediately and the member must use the new one.')) return;
  try {
    const result = await apiFetch('POST', `/api/admin/keys/${id}/regenerate`);
    document.getElementById('key-reveal-value').textContent = result.key;
    document.getElementById('key-reveal-box').hidden = false;
    document.getElementById('key-reveal-box').scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    loadTeamPage();
  } catch (e) { alert(e.message); }
}

async function deleteTeamKey(id) {
  if (!confirm('Delete this key? The member will lose access immediately.')) return;
  try { await apiFetch('DELETE', `/api/admin/keys/${id}`); loadTeamPage(); }
  catch (e) { alert(e.message); }
}

function initKeyForm() {
  const form    = document.getElementById('key-form');
  const msg     = document.getElementById('key-form-msg');
  const reveal  = document.getElementById('key-reveal-box');
  const revVal  = document.getElementById('key-reveal-value');
  const revCopy = document.getElementById('key-reveal-copy');

  form.addEventListener('submit', async e => {
    e.preventDefault();
    const name = document.getElementById('key-name').value.trim();
    const role = document.getElementById('key-role').value;
    if (!name) return;
    msg.textContent = '';
    try {
      const result = await apiFetch('POST', '/api/admin/keys', { name, role });
      revVal.textContent = result.key;
      reveal.hidden = false;
      reveal.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      document.getElementById('key-name').value = '';
      msg.style.color = 'var(--success)';
      msg.textContent = 'Key created!';
      loadTeamPage();
    } catch (err) {
      msg.style.color = 'var(--danger)';
      msg.textContent = err.message;
    }
    setTimeout(() => { msg.textContent = ''; }, 4000);
  });

  revCopy.addEventListener('click', () => {
    navigator.clipboard.writeText(revVal.textContent);
    revCopy.innerHTML = '<i class="fa-solid fa-check"></i> Copied!';
    setTimeout(() => { revCopy.innerHTML = '<i class="fa-solid fa-copy"></i> Copy Key'; }, 2000);
  });
}

async function changeMasterKey() {
  if (!confirm('This will immediately invalidate your current admin key. You will be logged out and must use the new key. Continue?')) return;
  const btn = document.getElementById('change-admin-key-btn');
  btn.disabled = true;
  try {
    const result = await apiFetch('POST', '/api/admin/change-master-key');
    const revealBox = document.getElementById('admin-key-reveal-box');
    const revealVal = document.getElementById('admin-key-reveal-value');
    const revealCopy = document.getElementById('admin-key-reveal-copy');
    const msgEl = document.getElementById('admin-key-logout-msg');
    revealVal.textContent = result.new_key;
    revealBox.hidden = false;
    revealBox.scrollIntoView({ behavior: 'smooth', block: 'nearest' });

    revealCopy.onclick = () => {
      navigator.clipboard.writeText(result.new_key);
      revealCopy.innerHTML = '<i class="fa-solid fa-check"></i> Copied!';
      setTimeout(() => { revealCopy.innerHTML = '<i class="fa-solid fa-copy"></i> Copy Key'; }, 2000);
    };

    let secs = 15;
    msgEl.textContent = `Logging out in ${secs} seconds…`;
    const countdown = setInterval(() => {
      secs--;
      if (secs <= 0) {
        clearInterval(countdown);
        localStorage.removeItem(LS_KEY);
        apiKey = '';
        location.reload();
      } else {
        msgEl.textContent = `Logging out in ${secs} second${secs !== 1 ? 's' : ''}…`;
      }
    }, 1000);
  } catch (e) {
    alert('Failed: ' + e.message);
    btn.disabled = false;
  }
}

// ── Bandwidth Analytics ────────────────────────────────────────────────────────

let bwChart      = null;
let bwActiveDays = 30;

async function loadBandwidthStats() {
  const statsEl     = document.getElementById('bw-stats');
  const providersEl = document.getElementById('bw-providers');
  statsEl.innerHTML = '<p style="color:var(--muted);font-size:.875rem;grid-column:1/-1;text-align:center"><i class="fa-solid fa-spinner fa-spin"></i> Loading…</p>';
  providersEl.innerHTML = '';

  let data;
  try {
    data = await apiFetch('GET', `/api/admin/bandwidth?days=${bwActiveDays}`);
  } catch (e) {
    statsEl.innerHTML = `<p style="color:var(--danger);grid-column:1/-1">${escHtml(e.message)}</p>`;
    return;
  }

  const avgPerDl = data.period_downloads > 0
    ? formatBytes(Math.round(data.period_bytes / data.period_downloads))
    : '—';

  statsEl.innerHTML = `
    <div class="stat-card">
      <div class="stat-icon" style="background:linear-gradient(135deg,#6366f1,#4f46e5);color:#fff;box-shadow:0 4px 12px rgba(99,102,241,.35)"><i class="fa-solid fa-arrow-right-arrow-left"></i></div>
      <div><div class="stat-label">Bandwidth Served</div><div class="stat-value">${formatBytes(data.period_bytes)}</div></div>
    </div>
    <div class="stat-card">
      <div class="stat-icon" style="background:linear-gradient(135deg,#10b981,#059669);color:#fff;box-shadow:0 4px 12px rgba(16,185,129,.35)"><i class="fa-solid fa-download"></i></div>
      <div><div class="stat-label">Downloads</div><div class="stat-value">${data.period_downloads.toLocaleString()}</div></div>
    </div>
    <div class="stat-card">
      <div class="stat-icon" style="background:linear-gradient(135deg,#f59e0b,#d97706);color:#fff;box-shadow:0 4px 12px rgba(245,158,11,.35)"><i class="fa-solid fa-scale-balanced"></i></div>
      <div><div class="stat-label">Avg per Download</div><div class="stat-value">${avgPerDl}</div></div>
    </div>
    <div class="stat-card">
      <div class="stat-icon" style="background:linear-gradient(135deg,#8b5cf6,#7c3aed);color:#fff;box-shadow:0 4px 12px rgba(139,92,246,.35)"><i class="fa-solid fa-database"></i></div>
      <div><div class="stat-label">All-Time Total</div><div class="stat-value">${formatBytes(data.alltime_bytes)}</div></div>
    </div>`;

  // Daily bar chart
  const ctx = document.getElementById('bw-chart').getContext('2d');
  if (bwChart) bwChart.destroy();
  bwChart = new Chart(ctx, {
    type: 'bar',
    data: {
      labels: data.daily.map(d => d.date),
      datasets: [{
        label: 'Bandwidth',
        data: data.daily.map(d => d.bytes),
        backgroundColor: 'rgba(99,102,241,0.75)',
        borderRadius: 4,
        borderSkipped: false,
      }],
    },
    options: {
      responsive: true,
      plugins: {
        legend: { display: false },
        tooltip: {
          callbacks: {
            label: c => formatBytes(c.parsed.y) + ' served',
            afterLabel: (c) => {
              const d = data.daily[c.dataIndex];
              return d.downloads + ' download' + (d.downloads !== 1 ? 's' : '');
            },
          },
        },
      },
      scales: {
        y: {
          beginAtZero: true,
          ticks: { callback: v => formatBytes(v), font: { size: 11 } },
          grid: { color: 'rgba(0,0,0,.05)' },
        },
        x: { ticks: { font: { size: 11 } } },
      },
    },
  });

  // Provider breakdown
  if (!data.providers.length) {
    providersEl.innerHTML = '<p style="color:var(--muted);font-size:.85rem;text-align:center;padding:.75rem 0">No data for this period.</p>';
    return;
  }

  const totalBytes = data.period_bytes || 1;
  providersEl.innerHTML = `
    <div style="font-size:.75rem;font-weight:700;color:var(--muted);letter-spacing:.04em;margin-bottom:.75rem;text-transform:uppercase">Provider Breakdown</div>
    ${data.providers.map(p => {
      const pct = Math.max(1, Math.round((p.bytes / totalBytes) * 100));
      return `
        <div class="bw-provider-row">
          <div class="bw-provider-name">${escHtml(p.name)}</div>
          <div class="bw-bar-track"><div class="bw-bar-fill" style="width:${pct}%"></div></div>
          <div class="bw-pct">${pct}%</div>
          <div class="bw-bytes">${formatBytes(p.bytes)}</div>
          <div class="bw-dl-cnt"><i class="fa-solid fa-download" style="font-size:.65rem"></i> ${p.downloads.toLocaleString()}</div>
        </div>`;
    }).join('')}`;
}

// ── Downloads Analytics ───────────────────────────────────────────────────────

let dlTimeChart   = null;
let dlDeviceChart = null;
let dlActiveDays  = 7;

function countryFlag(code) {
  if (!code || code.length !== 2 || code === '??') return '🌍';
  const a = code.toUpperCase().charCodeAt(0) - 65 + 0x1F1E6;
  const b = code.toUpperCase().charCodeAt(1) - 65 + 0x1F1E6;
  return String.fromCodePoint(a, b);
}

function dlEmpty(msg) {
  return `<p class="dl-empty">${msg}</p>`;
}

async function loadDownloadsPage() {
  document.querySelectorAll('.dl-period-btn').forEach(b => {
    b.classList.toggle('active', parseInt(b.dataset.days) === dlActiveDays);
  });

  ['dl-stat-total','dl-stat-ips','dl-stat-countries','dl-stat-avg'].forEach(id => {
    document.getElementById(id).textContent = '…';
  });
  ['dl-countries','dl-os','dl-top-files'].forEach(id => {
    document.getElementById(id).innerHTML = dlEmpty('Loading…');
  });

  let data;
  try {
    data = await apiFetch('GET', `/api/analytics/downloads?days=${dlActiveDays}`);
  } catch (e) {
    ['dl-countries','dl-os','dl-top-files'].forEach(id => {
      document.getElementById(id).innerHTML = dlEmpty('Failed to load data.');
    });
    return;
  }

  document.getElementById('dl-stat-total').textContent     = data.total.toLocaleString();
  document.getElementById('dl-stat-ips').textContent       = data.unique_ips.toLocaleString();
  document.getElementById('dl-stat-countries').textContent = data.unique_countries.toLocaleString();
  const avg = dlActiveDays > 0 ? (data.total / dlActiveDays).toFixed(1) : '0';
  document.getElementById('dl-stat-avg').textContent = avg;

  // Downloads over time — line chart
  const timeCtx = document.getElementById('dl-time-chart').getContext('2d');
  if (dlTimeChart) dlTimeChart.destroy();
  dlTimeChart = new Chart(timeCtx, {
    type: 'line',
    data: {
      labels: data.per_day.map(d => d.date),
      datasets: [{
        label: 'Downloads',
        data: data.per_day.map(d => d.count),
        borderColor: '#6366f1',
        backgroundColor: 'rgba(99,102,241,.12)',
        fill: true,
        tension: 0.4,
        pointRadius: dlActiveDays <= 7 ? 4 : 2,
        pointBackgroundColor: '#6366f1',
      }],
    },
    options: {
      responsive: true,
      plugins: { legend: { display: false }, tooltip: { mode: 'index', intersect: false } },
      scales: {
        y: { beginAtZero: true, ticks: { precision: 0 }, grid: { color: 'rgba(0,0,0,.04)' } },
        x: { grid: { display: false }, ticks: { maxTicksLimit: dlActiveDays <= 7 ? 7 : 10 } },
      },
    },
  });

  // Device types — doughnut
  const deviceCtx = document.getElementById('dl-device-chart').getContext('2d');
  if (dlDeviceChart) dlDeviceChart.destroy();
  if (data.devices.length) {
    const DEVICE_COLORS = { Desktop: '#6366f1', Mobile: '#059669', Tablet: '#d97706', Unknown: '#94a3b8' };
    dlDeviceChart = new Chart(deviceCtx, {
      type: 'doughnut',
      data: {
        labels: data.devices.map(d => d.type),
        datasets: [{
          data: data.devices.map(d => d.count),
          backgroundColor: data.devices.map(d => DEVICE_COLORS[d.type] || '#94a3b8'),
          borderWidth: 3,
          borderColor: '#fff',
        }],
      },
      options: {
        responsive: true,
        cutout: '62%',
        plugins: {
          legend: { position: 'bottom', labels: { font: { size: 12, family: 'Inter' }, padding: 12 } },
        },
      },
    });
  }

  // Top countries
  const countriesEl = document.getElementById('dl-countries');
  if (!data.top_countries.length) {
    countriesEl.innerHTML = dlEmpty('No download data yet for this period.');
  } else {
    const max = data.top_countries[0].count;
    countriesEl.innerHTML = data.top_countries.map(c => `
      <div class="dl-row">
        <span class="dl-flag">${countryFlag(c.country_code)}</span>
        <span class="dl-row-label">${escHtml(c.country || 'Unknown')}</span>
        <div class="dl-bar-wrap"><div class="dl-bar" style="width:${Math.round(c.count / max * 100)}%"></div></div>
        <span class="dl-row-count">${c.count.toLocaleString()}</span>
      </div>`).join('');
  }

  // OS breakdown
  const osEl = document.getElementById('dl-os');
  if (!data.os_breakdown.length) {
    osEl.innerHTML = dlEmpty('No download data yet for this period.');
  } else {
    const maxOs = data.os_breakdown[0].count;
    const OS_ICONS = {
      Windows: 'fa-windows', macOS: 'fa-apple', iOS: 'fa-apple',
      Android: 'fa-android', Linux: 'fa-linux', ChromeOS: 'fa-chrome', Unknown: 'fa-circle-question',
    };
    osEl.innerHTML = data.os_breakdown.map(o => `
      <div class="dl-row">
        <span class="dl-os-icon"><i class="fa-brands ${OS_ICONS[o.os] || 'fa-circle-question'}"></i></span>
        <span class="dl-row-label">${escHtml(o.os)}</span>
        <div class="dl-bar-wrap"><div class="dl-bar dl-bar-os" style="width:${Math.round(o.count / maxOs * 100)}%"></div></div>
        <span class="dl-row-count">${o.count.toLocaleString()}</span>
      </div>`).join('');
  }

  // Top files
  const filesEl = document.getElementById('dl-top-files');
  if (!data.top_files.length) {
    filesEl.innerHTML = dlEmpty('No download data yet for this period.');
  } else {
    filesEl.innerHTML = `
      <table class="files-table">
        <thead><tr>
          <th style="width:2rem">#</th>
          <th>Filename</th>
          <th style="width:9rem">Downloads</th>
        </tr></thead>
        <tbody>
          ${data.top_files.map((f, i) => `
            <tr>
              <td style="color:var(--muted);font-size:.8rem;font-weight:600">${i + 1}</td>
              <td>${fileIcon(f.filename)} <span class="tf-name">${escHtml(f.filename)}</span></td>
              <td><span class="dl-count-badge">${f.count.toLocaleString()}</span></td>
            </tr>`).join('')}
        </tbody>
      </table>`;
  }

}

// ── Referrers ─────────────────────────────────────────────────────────────────

let refActiveDays = 7;   // number of days, or the strings 'today' / 'yesterday'

async function loadReferrersPage() {
  document.querySelectorAll('#ref-period-tabs .dl-period-btn').forEach(b => {
    b.classList.toggle('active', String(b.dataset.days) === String(refActiveDays));
  });

  document.getElementById('ref-stat-total').textContent   = '—';
  document.getElementById('ref-stat-domains').textContent = '—';
  document.getElementById('ref-domain-list').innerHTML    = '<p class="dl-empty" style="padding:1.5rem">Loading…</p>';

  const query = (refActiveDays === 'today' || refActiveDays === 'yesterday')
    ? `day=${refActiveDays}`
    : `days=${refActiveDays}`;
  let data;
  try {
    data = await apiFetch('GET', `/api/analytics/referrers?${query}`);
  } catch (e) {
    document.getElementById('ref-domain-list').innerHTML =
      `<p style="padding:1.5rem;color:var(--danger);font-size:.875rem">${escHtml(e.message)}</p>`;
    return;
  }

  document.getElementById('ref-stat-total').textContent   = (data.total_visits || 0).toLocaleString();
  document.getElementById('ref-stat-domains').textContent = (data.unique_domains || 0).toLocaleString();

  const domains = data.top_domains || [];
  const listEl  = document.getElementById('ref-domain-list');

  if (!domains.length) {
    listEl.innerHTML = (refActiveDays === 'today' || refActiveDays === 'yesterday')
      ? `<p class="dl-empty" style="padding:1.5rem">No referred visits ${refActiveDays}.</p>`
      : '<p class="dl-empty" style="padding:1.5rem">No referrer data yet. Visits from external sites will appear here.</p>';
    return;
  }

  const maxCount = domains[0].count || 1;
  listEl.innerHTML = `
    <table style="width:100%;border-collapse:collapse">
      <thead>
        <tr style="font-size:.75rem;font-weight:600;color:var(--muted);text-transform:uppercase;letter-spacing:.05em">
          <th style="padding:.65rem 1.25rem;text-align:left">Domain</th>
          <th style="padding:.65rem 1.25rem;text-align:left">Activity</th>
          <th style="padding:.65rem 1.25rem;text-align:right">Visits</th>
        </tr>
      </thead>
      <tbody>${domains.map((d, i) => {
        const pct = Math.round((d.count / maxCount) * 100);
        return `
        <tr style="border-top:1px solid var(--border)${i === 0 ? ';background:var(--primary-lite)' : ''}">
          <td style="padding:.8rem 1.25rem">
            <div style="display:flex;align-items:center;gap:.6rem">
              <img src="https://www.google.com/s2/favicons?domain=${encodeURIComponent(d.domain)}&sz=16"
                   width="16" height="16" style="border-radius:3px;flex-shrink:0"
                   onerror="this.style.display='none'">
              <span style="font-weight:600;font-size:.875rem;color:var(--text)">${escHtml(d.domain)}</span>
              ${i === 0 ? '<span class="ref-rank-badge">#1</span>' : ''}
            </div>
          </td>
          <td style="padding:.8rem 1.25rem;min-width:140px">
            <div style="background:var(--border);border-radius:4px;height:6px;overflow:hidden">
              <div style="background:var(--primary);height:100%;width:${pct}%;border-radius:4px;transition:width .3s"></div>
            </div>
          </td>
          <td style="padding:.8rem 1.25rem;text-align:right;font-weight:700;font-size:.9rem;color:var(--text)">
            ${d.count.toLocaleString()}
          </td>
        </tr>`;
      }).join('')}</tbody>
    </table>`;
}

// ── Pop-up Clicks ─────────────────────────────────────────────────────────────

let popTimeChart   = null;
let popDeviceChart = null;
let popActiveDays  = 7;   // number of days, or 'today' / 'yesterday'

async function loadPopupPage() {
  document.querySelectorAll('#pop-period-tabs .dl-period-btn').forEach(b => {
    b.classList.toggle('active', String(b.dataset.days) === String(popActiveDays));
  });
  ['pop-stat-total','pop-stat-script','pop-stat-direct','pop-stat-countries','pop-stat-avg'].forEach(id => {
    const el = document.getElementById(id); if (el) el.textContent = '…';
  });
  ['pop-countries','pop-devices'].forEach(id => {
    document.getElementById(id).innerHTML = dlEmpty('Loading…');
  });

  const single = (popActiveDays === 'today' || popActiveDays === 'yesterday');
  const query  = single ? `day=${popActiveDays}` : `days=${popActiveDays}`;
  let data;
  try {
    data = await apiFetch('GET', `/api/analytics/popup?${query}`);
  } catch (e) {
    ['pop-countries','pop-devices'].forEach(id => {
      document.getElementById(id).innerHTML = dlEmpty('Failed to load data.');
    });
    return;
  }

  const total = data.total_clicks || 0;
  document.getElementById('pop-stat-total').textContent     = total.toLocaleString();
  document.getElementById('pop-stat-script').textContent    = (data.script_clicks || 0).toLocaleString();
  document.getElementById('pop-stat-direct').textContent    = (data.direct_clicks || 0).toLocaleString();
  document.getElementById('pop-stat-countries').textContent = (data.top_countries || []).length.toLocaleString();
  const avg = (!single && popActiveDays > 0) ? (total / popActiveDays).toFixed(1) : total.toLocaleString();
  document.getElementById('pop-stat-avg').textContent = avg;

  // Clicks over time — line chart (hidden for single-day views)
  const timeCard = document.getElementById('pop-time-chart').closest('.card');
  if (popTimeChart) { popTimeChart.destroy(); popTimeChart = null; }
  if (single || !(data.per_day || []).length) {
    if (timeCard) timeCard.style.display = single ? 'none' : '';
  } else {
    if (timeCard) timeCard.style.display = '';
    const ctx = document.getElementById('pop-time-chart').getContext('2d');
    const pr = popActiveDays <= 7 ? 4 : 2;
    popTimeChart = new Chart(ctx, {
      type: 'line',
      data: {
        labels: data.per_day.map(d => d.date),
        datasets: [
          {
            label: 'Script ad',
            data: data.per_day.map(d => d.script || 0),
            borderColor: '#6366f1',
            backgroundColor: 'rgba(99,102,241,.12)',
            fill: true, tension: 0.4, pointRadius: pr, pointBackgroundColor: '#6366f1',
          },
          {
            label: 'Direct link',
            data: data.per_day.map(d => d.direct || 0),
            borderColor: '#059669',
            backgroundColor: 'rgba(5,150,105,.12)',
            fill: true, tension: 0.4, pointRadius: pr, pointBackgroundColor: '#059669',
          },
        ],
      },
      options: {
        responsive: true,
        plugins: { legend: { display: true, position: 'bottom', labels: { font: { size: 12, family: 'Inter' }, padding: 12 } }, tooltip: { mode: 'index', intersect: false } },
        scales: {
          y: { beginAtZero: true, ticks: { precision: 0 }, grid: { color: 'rgba(0,0,0,.04)' } },
          x: { grid: { display: false }, ticks: { maxTicksLimit: popActiveDays <= 7 ? 7 : 10 } },
        },
      },
    });
  }

  // Device doughnut
  const devices = data.devices || [];
  const devCtx = document.getElementById('pop-device-chart').getContext('2d');
  if (popDeviceChart) { popDeviceChart.destroy(); popDeviceChart = null; }
  if (devices.length) {
    const DEVICE_COLORS = { Desktop: '#a855f7', Mobile: '#059669', Tablet: '#d97706', Unknown: '#94a3b8' };
    popDeviceChart = new Chart(devCtx, {
      type: 'doughnut',
      data: {
        labels: devices.map(d => d.type),
        datasets: [{
          data: devices.map(d => d.count),
          backgroundColor: devices.map(d => DEVICE_COLORS[d.type] || '#94a3b8'),
          borderWidth: 3, borderColor: '#fff',
        }],
      },
      options: {
        responsive: true, cutout: '62%',
        plugins: { legend: { position: 'bottom', labels: { font: { size: 12, family: 'Inter' }, padding: 12 } } },
      },
    });
  }

  // Top countries
  const countriesEl = document.getElementById('pop-countries');
  const countries = data.top_countries || [];
  if (!countries.length) {
    countriesEl.innerHTML = dlEmpty(single ? `No pop-up clicks ${popActiveDays}.` : 'No pop-up clicks yet for this period.');
  } else {
    const max = countries[0].count || 1;
    countriesEl.innerHTML = countries.map(c => `
      <div class="dl-row">
        <span class="dl-flag">${countryFlag(c.country_code)}</span>
        <span class="dl-row-label">${escHtml(c.country || 'Unknown')}</span>
        <div class="dl-bar-wrap"><div class="dl-bar" style="width:${Math.round(c.count / max * 100)}%"></div></div>
        <span class="dl-row-count">${c.count.toLocaleString()}</span>
      </div>`).join('');
  }

  // Devices list
  const devEl = document.getElementById('pop-devices');
  if (!devices.length) {
    devEl.innerHTML = dlEmpty(single ? `No pop-up clicks ${popActiveDays}.` : 'No pop-up clicks yet for this period.');
  } else {
    const maxD = devices[0].count || 1;
    const DEV_ICONS = { Desktop: 'fa-desktop', Mobile: 'fa-mobile-screen', Tablet: 'fa-tablet-screen-button', Unknown: 'fa-circle-question' };
    devEl.innerHTML = devices.map(d => `
      <div class="dl-row">
        <span class="dl-os-icon"><i class="fa-solid ${DEV_ICONS[d.type] || 'fa-circle-question'}"></i></span>
        <span class="dl-row-label">${escHtml(d.type)}</span>
        <div class="dl-bar-wrap"><div class="dl-bar dl-bar-os" style="width:${Math.round(d.count / maxD * 100)}%"></div></div>
        <span class="dl-row-count">${d.count.toLocaleString()}</span>
      </div>`).join('');
  }
}

// ── Pop-up Rotation Test ───────────────────────────────────────────────────────
let _rotWired = false;

async function loadRotationPage() {
  if (!_rotWired) {
    _rotWired = true;
    document.getElementById('rot-refresh').addEventListener('click', loadRotationPage);
    document.getElementById('rot-cc-test').addEventListener('click', rotTestCountry);
    document.getElementById('rot-cc-input').addEventListener('keydown', e => {
      if (e.key === 'Enter') rotTestCountry();
    });
    document.getElementById('rot-live').addEventListener('click', rotRunLive);
  }
  const cfg = document.getElementById('rot-config');
  const seqEl = document.getElementById('rot-sequence');
  cfg.innerHTML = '<p class="dl-empty">Loading…</p>';
  seqEl.innerHTML = '<p class="dl-empty">Loading…</p>';

  let d;
  try {
    d = await apiFetch('GET', '/api/admin/popup-rotation');
  } catch (e) {
    cfg.innerHTML = '<p class="dl-empty">Failed to load.</p>';
    return;
  }
  _rotData = d;

  // Config summary
  const yes = '<span style="color:var(--success);font-weight:600">● set</span>';
  const no  = '<span style="color:var(--muted)">○ not set</span>';
  const ratio = (d.has_script && d.direct_url)
    ? `<strong>${d.direct_count} direct : ${d.script_count} script</strong> (cycle of ${d.cycle})`
    : (d.has_script ? '<strong>script only</strong> (no direct link set)'
                    : (d.direct_url ? '<strong>direct only</strong> (no script set)' : '—'));
  cfg.innerHTML = `
    <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(220px,1fr));gap:.8rem">
      <div><div style="font-size:.78rem;color:var(--muted)">Rotation</div><div>${ratio}</div></div>
      <div><div style="font-size:.78rem;color:var(--muted)">Direct link (desktop)</div><div>${d.direct_url ? yes : no}</div></div>
      <div><div style="font-size:.78rem;color:var(--muted)">Direct link (mobile)</div><div>${d.direct_url_mobile ? yes : no}</div></div>
      <div><div style="font-size:.78rem;color:var(--muted)">Script ad</div><div>${d.has_script ? yes : no}</div></div>
      <div><div style="font-size:.78rem;color:var(--muted)">Geo rules</div><div>${d.geo_rules.length ? ('<strong>' + d.geo_rules.length + '</strong> countries') : no}</div></div>
      <div><div style="font-size:.78rem;color:var(--muted)">Live counter (this worker)</div><div><strong>${d.live_counter}</strong></div></div>
    </div>
    ${d.geo_rules.length ? '<div style="margin-top:1rem">' + d.geo_rules.map(r =>
      `<div style="font-size:.82rem;margin:.2rem 0"><span style="font-weight:700">${escHtml(r.country_code)}</span> → <span style="font-family:monospace;color:var(--muted)">${escHtml(r.url)}</span></div>`
    ).join('') + '</div>' : ''}`;

  // Sequence chips
  if (!d.sequence.length) {
    seqEl.innerHTML = '<p class="dl-empty">Nothing configured — set a direct link and/or a script ad on the Ads page.</p>';
    document.getElementById('rot-seq-legend').innerHTML = '';
  } else {
    seqEl.innerHTML = d.sequence.map((m, i) => {
      const isS = m === 'script';
      const bg = isS ? 'rgba(99,102,241,.15)' : 'rgba(5,150,105,.15)';
      const col = isS ? '#4f46e5' : '#059669';
      const label = isS ? 'Script' : 'Direct';
      return `<span title="Visitor ${i + 1}" style="display:inline-flex;align-items:center;gap:.3rem;background:${bg};color:${col};font-size:.75rem;font-weight:600;padding:.3rem .55rem;border-radius:6px">${i + 1}. ${label}</span>`;
    }).join('');
    const nD = d.sequence.filter(m => m === 'direct').length;
    const nS = d.sequence.length - nD;
    document.getElementById('rot-seq-legend').innerHTML =
      `Of the next ${d.sequence.length} non-geo-locked visitors: <strong style="color:#059669">${nD} direct</strong>, <strong style="color:#4f46e5">${nS} script</strong>. ` +
      `<span style="color:var(--muted)">Rotation is tracked per server worker, so the live pattern across all visitors interleaves these.</span>`;
  }

  // Your geolocation
  const geo = document.getElementById('rot-geo');
  const cc = d.your_country_code && d.your_country_code !== '??' ? d.your_country_code : null;
  geo.innerHTML = `
    <div style="font-size:.9rem">
      Detected as <strong>${escHtml(d.your_country || 'Unknown')}${cc ? ' (' + escHtml(cc) + ')' : ''}</strong>
      <span style="color:var(--muted)">· IP ${escHtml(d.your_ip || '—')}</span>
    </div>
    <div style="margin-top:.6rem;font-size:.88rem">${
      d.your_locked_url
        ? `<span style="color:var(--success);font-weight:600"><i class="fa-solid fa-lock"></i> Geo-locked</span> — your pop-up always opens:<br><span style="font-family:monospace;color:var(--muted)">${escHtml(d.your_locked_url)}</span>`
        : (d.geo_rules.length
            ? `<span style="color:var(--warning,#d97706);font-weight:600"><i class="fa-solid fa-unlock"></i> Not geo-locked.</span> ${d.geo_rules.length} geo rule(s) are set (${d.geo_rules.map(r => escHtml(r.country_code)).join(', ')}), but <strong>none for ${cc ? escHtml(cc) : 'your country'}</strong>, so you follow the normal direct/script rotation.`
            : `<span style="color:var(--warning,#d97706);font-weight:600"><i class="fa-solid fa-unlock"></i> No geo rules are configured.</span> To force a country to a link, add a rule like <code>${cc ? escHtml(cc) : 'PK'}=https://…</code> in <strong>Ads → Pop-up — Geo-locked Direct Links</strong> (not the Pop-up Ad URL field).`)
    }</div>
    ${(!cc) ? '<div style="margin-top:.6rem;font-size:.8rem;color:var(--warning,#d97706)">Country is Unknown — geolocation did not resolve your IP, so geo rules can\'t match. (Private/local IP, or the geo database/API is unavailable.)</div>' : ''}`;
}

let _rotData = null;

function rotTestCountry() {
  const el = document.getElementById('rot-cc-result');
  const cc = (document.getElementById('rot-cc-input').value || '').trim().toUpperCase();
  if (cc.length !== 2) { el.innerHTML = '<span style="color:var(--muted)">Enter a 2-letter code.</span>'; return; }
  const rule = (_rotData && _rotData.geo_rules || []).find(r => r.country_code === cc);
  if (rule) {
    el.innerHTML = `<span style="color:var(--success);font-weight:600">${cc} is locked</span> → <span style="font-family:monospace">${escHtml(rule.url)}</span>`;
  } else {
    el.innerHTML = `<span style="color:var(--muted)">${cc} is not geo-locked — follows the direct/script rotation.</span>`;
  }
}

async function rotRunLive() {
  const log = document.getElementById('rot-live-log');
  let r;
  try {
    r = await apiFetch('GET', '/api/popup/decision');
  } catch (e) {
    log.innerHTML = '<span style="color:var(--danger,#dc2626)">Request failed.</span>' + (log.innerHTML ? '<br>' + log.innerHTML : '');
    return;
  }
  const t = new Date().toLocaleTimeString();
  const mode = r.mode === 'script' ? '<span style="color:#4f46e5;font-weight:600">SCRIPT</span>'
             : r.mode === 'direct' ? '<span style="color:#059669;font-weight:600">DIRECT</span>'
             : '<span style="color:var(--muted)">NONE</span>';
  const url = r.url ? ' → ' + escHtml(r.url) : '';
  log.innerHTML = `${t} — ${mode}${url}` + (log.innerHTML ? '<br>' + log.innerHTML : '');
}

// ── Live Visitors (Google-Analytics-style realtime) ─────────────────────────────
let _liveTimer = null;
let liveMinuteChart = null, liveDeviceChart = null;

function stopLivePolling() {
  if (_liveTimer) { clearInterval(_liveTimer); _liveTimer = null; }
  if (liveMinuteChart) { liveMinuteChart.destroy(); liveMinuteChart = null; }
  if (liveDeviceChart) { liveDeviceChart.destroy(); liveDeviceChart = null; }
}

async function loadLivePage() {
  stopLivePolling();
  await refreshLive();
  _liveTimer = setInterval(refreshLive, 5000);   // GA-style live refresh
}

async function refreshLive() {
  let d;
  try {
    d = await apiFetch('GET', '/api/admin/live');
  } catch (e) {
    const st = document.getElementById('live-status');
    if (st) st.textContent = 'Failed to update';
    return;
  }
  document.getElementById('live-count').textContent = (d.active || 0).toLocaleString();
  const st = document.getElementById('live-status');
  if (st) st.textContent = 'Updated ' + new Date().toLocaleTimeString();

  // Per-minute bar chart (last 30 min) — update in place for a smooth GA feel.
  const pm = d.per_minute || [];
  const labels = pm.map(x => x.label);
  const data = pm.map(x => x.count);
  const canvas = document.getElementById('live-minute-chart');
  if (canvas) {
    if (liveMinuteChart) {
      liveMinuteChart.data.labels = labels;
      liveMinuteChart.data.datasets[0].data = data;
      liveMinuteChart.update('none');
    } else {
      liveMinuteChart = new Chart(canvas.getContext('2d'), {
        type: 'bar',
        data: { labels, datasets: [{
          data, backgroundColor: '#10b981', hoverBackgroundColor: '#059669',
          borderRadius: 2, barPercentage: 0.8, categoryPercentage: 0.9,
        }] },
        options: {
          responsive: true, maintainAspectRatio: false,
          plugins: { legend: { display: false },
            tooltip: { callbacks: { title: items => items[0].label,
              label: it => `${it.parsed.y} visitor${it.parsed.y === 1 ? '' : 's'}` } } },
          scales: {
            y: { beginAtZero: true, ticks: { precision: 0, maxTicksLimit: 4 }, grid: { color: 'rgba(0,0,0,.04)' } },
            x: { grid: { display: false }, ticks: { maxTicksLimit: 6, font: { size: 10 } } },
          },
          animation: { duration: 300 },
        },
      });
    }
  }

  // Devices doughnut + list
  const devices = d.by_device || [];
  const devCanvas = document.getElementById('live-device-chart');
  const DEVICE_COLORS = { Desktop: '#6366f1', Mobile: '#10b981', Tablet: '#f59e0b', Unknown: '#94a3b8' };
  if (devCanvas) {
    if (devices.length && liveDeviceChart) {
      liveDeviceChart.data.labels = devices.map(x => x.device);
      liveDeviceChart.data.datasets[0].data = devices.map(x => x.count);
      liveDeviceChart.data.datasets[0].backgroundColor = devices.map(x => DEVICE_COLORS[x.device] || '#94a3b8');
      liveDeviceChart.update('none');
    } else if (devices.length) {
      liveDeviceChart = new Chart(devCanvas.getContext('2d'), {
        type: 'doughnut',
        data: { labels: devices.map(x => x.device), datasets: [{
          data: devices.map(x => x.count),
          backgroundColor: devices.map(x => DEVICE_COLORS[x.device] || '#94a3b8'),
          borderWidth: 3, borderColor: '#fff',
        }] },
        options: { responsive: true, cutout: '62%', animation: { duration: 300 },
          plugins: { legend: { position: 'bottom', labels: { font: { size: 11, family: 'Inter' }, padding: 10 } } } },
      });
    } else if (liveDeviceChart) {
      liveDeviceChart.destroy(); liveDeviceChart = null;
    }
  }
  document.getElementById('live-devices').innerHTML = devices.length ? '' : dlEmpty('No one online right now.');

  // Top pages
  const pEl = document.getElementById('live-pages');
  const pages = d.by_page || [];
  if (!pages.length) {
    pEl.innerHTML = dlEmpty('No one online right now.');
  } else {
    const maxP = pages[0].count || 1;
    pEl.innerHTML = pages.map(p => `
      <div class="dl-row">
        <span class="dl-row-label" title="${escHtml(p.page)}" style="font-family:monospace;font-size:.8rem">${escHtml(p.page || '/')}</span>
        <div class="dl-bar-wrap"><div class="dl-bar" style="width:${Math.round(p.count / maxP * 100)}%"></div></div>
        <span class="dl-row-count">${p.count.toLocaleString()}</span>
      </div>`).join('');
  }

  // Locations (countries)
  const cEl = document.getElementById('live-countries');
  const countries = d.by_country || [];
  if (!countries.length) {
    cEl.innerHTML = dlEmpty('No one online right now.');
  } else {
    const max = countries[0].count || 1;
    cEl.innerHTML = countries.map(c => `
      <div class="dl-row">
        <span class="dl-flag">${countryFlag(c.country_code)}</span>
        <span class="dl-row-label">${escHtml(c.country || 'Unknown')}</span>
        <div class="dl-bar-wrap"><div class="dl-bar" style="width:${Math.round(c.count / max * 100)}%"></div></div>
        <span class="dl-row-count">${c.count.toLocaleString()}</span>
      </div>`).join('');
  }
}

// ── Access Requests ───────────────────────────────────────────────────────────

let reqActiveFilter = '';

async function loadRequestsPage() {
  const listEl = document.getElementById('req-list');
  listEl.innerHTML = '<p style="padding:1.5rem;color:var(--muted);font-size:.875rem;text-align:center">Loading…</p>';

  let data;
  try {
    const qs = reqActiveFilter ? `?status=${reqActiveFilter}` : '';
    data = await apiFetch('GET', `/api/admin/access-requests${qs}`);
  } catch (e) {
    listEl.innerHTML = `<p style="padding:1.5rem;color:var(--danger);font-size:.875rem;text-align:center">${e.message}</p>`;
    return;
  }

  // Update stats
  document.getElementById('req-stat-pending').textContent  = data.requests.filter(r => r.status === 'pending').length;
  document.getElementById('req-stat-approved').textContent = data.requests.filter(r => r.status === 'approved').length;
  document.getElementById('req-stat-rejected').textContent = data.requests.filter(r => r.status === 'rejected').length;
  updateReqBadge(data.pending_count);

  if (!data.requests.length) {
    listEl.innerHTML = '<p style="padding:1.5rem;color:var(--muted);font-size:.875rem;text-align:center">No requests found.</p>';
    return;
  }

  const statusBadge = s => {
    if (s === 'pending')  return '<span class="team-role" style="background:#fef3c7;color:#92400e">Pending</span>';
    if (s === 'approved') return '<span class="team-role team-role-member" style="background:#dcfce7;color:#166534">Approved</span>';
    return '<span class="team-role" style="background:#fee2e2;color:#991b1b">Rejected</span>';
  };

  listEl.innerHTML = `
    <table class="files-table">
      <thead><tr>
        <th>Name</th><th>Email</th><th>Reason</th><th>Status</th><th>Date</th><th>Actions</th>
      </tr></thead>
      <tbody>
        ${data.requests.map(r => `
          <tr>
            <td class="tf-name">${escHtml(r.name)}</td>
            <td style="font-size:.82rem">${escHtml(r.email)}</td>
            <td style="font-size:.8rem;color:var(--muted);max-width:200px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap"
                title="${escHtml(r.reason || '')}">${r.reason ? escHtml(r.reason) : '—'}</td>
            <td>${statusBadge(r.status)}</td>
            <td style="color:var(--muted);font-size:.8rem">${formatDate(r.created_at)}</td>
            <td><div class="tf-actions">
              ${r.status === 'pending' ? `
                <button class="btn-primary-sm" onclick="approveRequest('${escHtml(r.id)}')">
                  <i class="fa-solid fa-key"></i> Approve &amp; Generate Key
                </button>
                <button class="btn-sm danger" onclick="rejectRequest('${escHtml(r.id)}')">Reject</button>
              ` : ''}
              <button class="btn-sm danger" onclick="deleteRequest('${escHtml(r.id)}')">Delete</button>
            </div></td>
          </tr>`).join('')}
      </tbody>
    </table>`;
}

function updateReqBadge(count) {
  const badge = document.getElementById('req-nav-badge');
  if (!badge) return;
  if (count > 0) {
    badge.textContent = count > 99 ? '99+' : count;
    badge.hidden = false;
  } else {
    badge.hidden = true;
  }
}

async function approveRequest(id) {
  if (!confirm('Approve this request and generate a member API key?')) return;
  try {
    const result = await apiFetch('POST', `/api/admin/access-requests/${id}/approve`);
    document.getElementById('req-key-value').textContent   = result.key;
    document.getElementById('req-key-for-name').textContent  = result.name;
    document.getElementById('req-key-for-email').textContent = result.email;
    const revealEl = document.getElementById('req-key-reveal');
    revealEl.hidden = false;
    revealEl.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    loadRequestsPage();
  } catch (e) { alert(e.message); }
}

async function rejectRequest(id) {
  if (!confirm('Reject this request?')) return;
  try { await apiFetch('POST', `/api/admin/access-requests/${id}/reject`); loadRequestsPage(); }
  catch (e) { alert(e.message); }
}

async function deleteRequest(id) {
  if (!confirm('Delete this request permanently?')) return;
  try { await apiFetch('DELETE', `/api/admin/access-requests/${id}`); loadRequestsPage(); }
  catch (e) { alert(e.message); }
}

function initRequestsPage() {
  document.getElementById('req-key-copy').addEventListener('click', function () {
    const val = document.getElementById('req-key-value').textContent;
    navigator.clipboard.writeText(val).catch(() => {});
    this.innerHTML = '<i class="fa-solid fa-check"></i> Copied!';
    setTimeout(() => { this.innerHTML = '<i class="fa-solid fa-copy"></i> Copy Key'; }, 2500);
  });

  document.querySelectorAll('.req-filter-btn').forEach(btn => {
    btn.addEventListener('click', function () {
      document.querySelectorAll('.req-filter-btn').forEach(b => b.classList.remove('req-filter-active'));
      this.classList.add('req-filter-active');
      reqActiveFilter = this.dataset.status;
      loadRequestsPage();
    });
  });
}

// ── Support ───────────────────────────────────────────────────────────────────

let _supPollTimer = null;
let _supAdminFilter = '';
let _memberDrafts      = {};   // msgId -> draft text
let _adminDrafts       = {};   // msgId -> draft text
let _memberImgDrafts   = {};   // msgId -> { file, previewUrl }
let _adminImgDrafts    = {};   // msgId -> { file, previewUrl }
let _initMsgImg        = null; // { file, previewUrl } for the new-message form

function supStatusBadge(status) {
  const map = {
    open:    { bg: '#fef3c7', color: '#92400e', label: 'Open' },
    replied: { bg: '#dbeafe', color: '#1e40af', label: 'Replied' },
    closed:  { bg: '#dcfce7', color: '#166534', label: 'Closed' },
  };
  const s = map[status] || { bg: '#f1f5f9', color: '#475569', label: status };
  return `<span style="display:inline-block;padding:.15rem .55rem;border-radius:.75rem;font-size:.72rem;font-weight:600;background:${s.bg};color:${s.color}">${s.label}</span>`;
}

function formatDateTime(iso) {
  if (!iso) return '';
  return new Date(iso).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
}

async function loadSupportPage() {
  if (userRole === 'admin') {
    document.getElementById('support-admin-view').hidden = false;
    document.getElementById('support-member-view').hidden = true;
    await loadAdminSupportList();
  } else {
    document.getElementById('support-admin-view').hidden = true;
    document.getElementById('support-member-view').hidden = false;
    await loadMemberThreads();
  }
}

function supImgHtml(url) {
  if (!url) return '';
  return `<a href="${url}" target="_blank" rel="noopener"><img src="${url}" class="sup-bubble-img" alt="attachment"></a>`;
}

function renderConversation(m, isAdmin) {
  const bubbles = [];
  // First bubble: original member message
  bubbles.push(`
    <div class="sup-bubble sup-bubble-member">
      <div class="sup-bubble-meta">${isAdmin ? `<i class="fa-solid fa-user"></i> ${escHtml(m.member_name)}` : '<i class="fa-solid fa-user"></i> You'} · ${formatDateTime(m.created_at)}</div>
      <div class="sup-bubble-body">${escHtml(m.body)}</div>
      ${supImgHtml(m.attachment_url)}
    </div>`);
  // Follow-up replies in order
  (m.replies || []).forEach(r => {
    const isAdminBubble = r.sender === 'admin';
    bubbles.push(`
      <div class="sup-bubble ${isAdminBubble ? 'sup-bubble-admin' : 'sup-bubble-member'}">
        <div class="sup-bubble-meta">${isAdminBubble ? '<i class="fa-solid fa-shield-halved"></i> Admin' : (isAdmin ? `<i class="fa-solid fa-user"></i> ${escHtml(m.member_name)}` : '<i class="fa-solid fa-user"></i> You')} · ${formatDateTime(r.created_at)}</div>
        <div class="sup-bubble-body">${escHtml(r.body)}</div>
        ${supImgHtml(r.attachment_url)}
      </div>`);
  });
  return bubbles.join('');
}

async function loadMemberThreads() {
  const el = document.getElementById('support-thread-list');
  try {
    const msgs = await apiFetch('GET', '/api/support/messages');
    if (!msgs.length) {
      el.innerHTML = '<p style="padding:1.5rem;color:var(--muted);font-size:.875rem;text-align:center">No messages yet. Use the form above to contact admin.</p>';
      return;
    }
    el.innerHTML = msgs.map(m => `
      <div class="sup-thread">
        <div class="sup-thread-head">
          <span class="sup-thread-subject">${escHtml(m.subject)}</span>
          ${supStatusBadge(m.status)}
          <span class="sup-thread-time">${formatDateTime(m.created_at)}</span>
          <button class="btn-sm danger sup-delete-btn" onclick="memberDeleteSupportMsg('${escHtml(m.id)}')"><i class="fa-solid fa-trash"></i></button>
        </div>
        <div class="sup-conversation">${renderConversation(m, false)}</div>
        ${m.status === 'replied' ? `
          <div class="sup-member-reply-form">
            <textarea id="sup-mreply-input-${escHtml(m.id)}" rows="3" placeholder="Reply to admin…" style="width:100%;box-sizing:border-box;resize:vertical;padding:.5rem .75rem;border:1.5px solid var(--border);border-radius:.45rem;font-family:inherit;font-size:.85rem;background:var(--surface);color:var(--text)"></textarea>
            <div id="sup-mreply-imgpreview-${escHtml(m.id)}" class="sup-img-preview" style="display:none">
              <img id="sup-mreply-thumb-${escHtml(m.id)}" class="sup-img-thumb" src="" alt="preview">
              <button type="button" class="sup-img-clear" onclick="clearSupImg('member','${escHtml(m.id)}')"><i class="fa-solid fa-xmark"></i></button>
            </div>
            <div style="display:flex;gap:.6rem;margin-top:.5rem;align-items:center">
              <button class="btn-primary-sm" onclick="sendMemberReply('${escHtml(m.id)}')"><i class="fa-solid fa-paper-plane"></i> Send Reply</button>
              <label class="sup-attach-btn" title="Attach image">
                <i class="fa-solid fa-image"></i>
                <input type="file" accept="image/*" style="display:none" onchange="selectSupImg('member','${escHtml(m.id)}',this)">
              </label>
              <span id="sup-mreply-msg-${escHtml(m.id)}" class="ad-form-msg"></span>
            </div>
          </div>
        ` : m.status === 'open' && (m.replies || []).length > 0 ? `
          <p class="sup-awaiting"><i class="fa-solid fa-clock"></i> Awaiting admin reply…</p>
        ` : ''}
      </div>`).join('');

    // Restore text drafts and image previews, wire up input listeners
    msgs.forEach(m => {
      if (m.status !== 'replied') return;
      const ta = document.getElementById(`sup-mreply-input-${m.id}`);
      if (ta) {
        if (_memberDrafts[m.id]) ta.value = _memberDrafts[m.id];
        ta.addEventListener('input', () => { _memberDrafts[m.id] = ta.value; });
      }
      const imgDraft = _memberImgDrafts[m.id];
      if (imgDraft) {
        const preview = document.getElementById(`sup-mreply-imgpreview-${m.id}`);
        const thumb   = document.getElementById(`sup-mreply-thumb-${m.id}`);
        if (preview && thumb) { thumb.src = imgDraft.previewUrl; preview.style.display = 'flex'; }
      }
    });
  } catch (e) {
    el.innerHTML = `<p style="padding:1.5rem;color:var(--danger);font-size:.875rem;text-align:center">${e.message}</p>`;
  }
}

async function loadAdminSupportList() {
  const el = document.getElementById('support-admin-list');
  try {
    const url = _supAdminFilter ? `/api/admin/support/messages?status=${_supAdminFilter}` : '/api/admin/support/messages';
    const msgs = await apiFetch('GET', url);

    const counts = { open: 0, replied: 0, closed: 0 };
    msgs.forEach(m => { if (counts[m.status] !== undefined) counts[m.status]++; });
    document.getElementById('sup-stat-open').textContent    = counts.open;
    document.getElementById('sup-stat-replied').textContent = counts.replied;
    document.getElementById('sup-stat-closed').textContent  = counts.closed;
    updateSupportBadge(counts.open);

    if (!msgs.length) {
      el.innerHTML = '<p style="padding:1.5rem;color:var(--muted);font-size:.875rem;text-align:center">No messages.</p>';
      return;
    }
    el.innerHTML = msgs.map(m => `
      <div class="sup-admin-msg" id="sup-msg-${m.id}">
        <div class="sup-admin-head">
          <span class="sup-admin-who"><i class="fa-solid fa-user"></i> ${escHtml(m.member_name)}</span>
          <span class="sup-thread-subject">${escHtml(m.subject)}</span>
          ${supStatusBadge(m.status)}
          <span class="sup-thread-time">${formatDateTime(m.created_at)}</span>
          ${m.status !== 'closed' ? `<button class="btn-sm" onclick="closeSupportMsg('${escHtml(m.id)}')"><i class="fa-solid fa-xmark"></i> Close</button>` : ''}
          <button class="btn-sm danger" onclick="adminDeleteSupportMsg('${escHtml(m.id)}')"><i class="fa-solid fa-trash"></i> Delete</button>
        </div>
        <div class="sup-conversation">${renderConversation(m, true)}</div>
        ${m.status !== 'closed' ? `
          <div class="sup-reply-form" id="sup-reply-form-${escHtml(m.id)}">
            <textarea id="sup-reply-input-${escHtml(m.id)}" rows="3" placeholder="Write a reply…" style="width:100%;box-sizing:border-box;resize:vertical;padding:.5rem .75rem;border:1.5px solid var(--border);border-radius:.45rem;font-family:inherit;font-size:.8rem;background:var(--surface);color:var(--text)"></textarea>
            <div id="sup-reply-imgpreview-${escHtml(m.id)}" class="sup-img-preview" style="display:none">
              <img id="sup-reply-thumb-${escHtml(m.id)}" class="sup-img-thumb" src="" alt="preview">
              <button type="button" class="sup-img-clear" onclick="clearSupImg('admin','${escHtml(m.id)}')"><i class="fa-solid fa-xmark"></i></button>
            </div>
            <div style="display:flex;gap:.6rem;margin-top:.5rem;align-items:center">
              <button class="btn-primary-sm" onclick="sendSupportReply('${escHtml(m.id)}')"><i class="fa-solid fa-paper-plane"></i> Reply</button>
              <label class="sup-attach-btn" title="Attach image">
                <i class="fa-solid fa-image"></i>
                <input type="file" accept="image/*" style="display:none" onchange="selectSupImg('admin','${escHtml(m.id)}',this)">
              </label>
              <span id="sup-reply-msg-${escHtml(m.id)}" class="ad-form-msg"></span>
            </div>
          </div>
        ` : ''}
      </div>`).join('');

    // Restore text drafts, image previews, wire up input listeners
    msgs.forEach(m => {
      if (m.status === 'closed') return;
      const ta = document.getElementById(`sup-reply-input-${m.id}`);
      if (ta) {
        if (_adminDrafts[m.id]) ta.value = _adminDrafts[m.id];
        ta.addEventListener('input', () => { _adminDrafts[m.id] = ta.value; });
      }
      const imgDraft = _adminImgDrafts[m.id];
      if (imgDraft) {
        const preview = document.getElementById(`sup-reply-imgpreview-${m.id}`);
        const thumb   = document.getElementById(`sup-reply-thumb-${m.id}`);
        if (preview && thumb) { thumb.src = imgDraft.previewUrl; preview.style.display = 'flex'; }
      }
    });
  } catch (e) {
    el.innerHTML = `<p style="padding:1.5rem;color:var(--danger);font-size:.875rem;text-align:center">${e.message}</p>`;
  }
}

async function uploadSupImg(file) {
  const form = new FormData();
  form.append('file', file);
  const res = await fetch('/api/support/upload-image', {
    method: 'POST',
    headers: { 'X-API-Key': apiKey },
    body: form,
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({ detail: res.statusText }));
    throw new Error(err.detail || `Upload failed: HTTP ${res.status}`);
  }
  return (await res.json()).url;
}

function selectSupImg(side, msgId, input) {
  const file = input.files[0];
  if (!file) return;
  const previewUrl = URL.createObjectURL(file);
  const store = side === 'admin' ? _adminImgDrafts : _memberImgDrafts;
  store[msgId] = { file, previewUrl };
  const prefix = side === 'admin' ? 'sup-reply' : 'sup-mreply';
  const preview = document.getElementById(`${prefix}-imgpreview-${msgId}`);
  const thumb   = document.getElementById(`${prefix}-thumb-${msgId}`);
  if (preview && thumb) { thumb.src = previewUrl; preview.style.display = 'flex'; }
}

function clearSupImg(side, msgId) {
  const store = side === 'admin' ? _adminImgDrafts : _memberImgDrafts;
  if (store[msgId]) { URL.revokeObjectURL(store[msgId].previewUrl); delete store[msgId]; }
  const prefix = side === 'admin' ? 'sup-reply' : 'sup-mreply';
  const preview = document.getElementById(`${prefix}-imgpreview-${msgId}`);
  if (preview) preview.style.display = 'none';
  const thumb = document.getElementById(`${prefix}-thumb-${msgId}`);
  if (thumb) thumb.src = '';
}

function escHtml(str) {
  return String(str || '').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
}

async function sendSupportReply(msgId) {
  const input   = document.getElementById(`sup-reply-input-${msgId}`);
  const msgEl   = document.getElementById(`sup-reply-msg-${msgId}`);
  const reply   = (input ? input.value : '').trim();
  const imgDraft = _adminImgDrafts[msgId];
  if (!reply && !imgDraft) return;
  msgEl.textContent = '';
  try {
    let attachment_url = null;
    if (imgDraft) {
      msgEl.textContent = 'Uploading image…';
      attachment_url = await uploadSupImg(imgDraft.file);
      clearSupImg('admin', msgId);
    }
    await apiFetch('POST', `/api/admin/support/messages/${msgId}/reply`, { reply: reply || '📎', attachment_url });
    delete _adminDrafts[msgId];
    if (input) input.value = '';
    msgEl.style.color = 'var(--success)';
    msgEl.textContent = 'Sent!';
    await sleep(1200);
    await loadAdminSupportList();
  } catch (e) {
    msgEl.style.color = 'var(--danger)';
    msgEl.textContent = e.message;
  }
}

async function sendMemberReply(msgId) {
  const input    = document.getElementById(`sup-mreply-input-${msgId}`);
  const msgEl    = document.getElementById(`sup-mreply-msg-${msgId}`);
  const btn      = input ? input.closest('.sup-member-reply-form').querySelector('button') : null;
  const reply    = (input ? input.value : '').trim();
  const imgDraft = _memberImgDrafts[msgId];
  if (!reply && !imgDraft) return;
  if (btn) btn.disabled = true;
  msgEl.textContent = '';
  try {
    let attachment_url = null;
    if (imgDraft) {
      msgEl.textContent = 'Uploading image…';
      attachment_url = await uploadSupImg(imgDraft.file);
      clearSupImg('member', msgId);
    }
    await apiFetch('POST', `/api/support/messages/${msgId}/reply`, { reply: reply || '📎', attachment_url });
    delete _memberDrafts[msgId];
    msgEl.style.color = 'var(--success)';
    msgEl.textContent = 'Reply sent!';
    if (input) input.value = '';
    await sleep(1200);
    await loadMemberThreads();
  } catch (e) {
    if (btn) btn.disabled = false;
    msgEl.style.color = 'var(--danger)';
    msgEl.textContent = e.message;
  }
}

async function closeSupportMsg(msgId) {
  if (!confirm('Close this support message?')) return;
  try {
    await apiFetch('POST', `/api/admin/support/messages/${msgId}/close`);
    await loadAdminSupportList();
  } catch (e) { alert(e.message); }
}

async function adminDeleteSupportMsg(msgId) {
  if (!confirm('Permanently delete this conversation? This cannot be undone.')) return;
  try {
    await apiFetch('DELETE', `/api/admin/support/messages/${msgId}`);
    delete _adminDrafts[msgId];
    await loadAdminSupportList();
  } catch (e) { alert(e.message); }
}

async function memberDeleteSupportMsg(msgId) {
  if (!confirm('Delete this conversation?')) return;
  try {
    await apiFetch('DELETE', `/api/support/messages/${msgId}`);
    delete _memberDrafts[msgId];
    await loadMemberThreads();
  } catch (e) { alert(e.message); }
}

function updateSupportBadge(count) {
  const badge = document.getElementById('support-nav-badge');
  if (!badge) return;
  if (count > 0) {
    badge.textContent = count > 99 ? '99+' : count;
    badge.hidden = false;
  } else {
    badge.hidden = true;
  }
}

function initSupportPage() {
  const form = document.getElementById('support-form');
  if (form) {
    form.addEventListener('submit', async e => {
      e.preventDefault();
      const subject = document.getElementById('support-subject').value.trim();
      const body    = document.getElementById('support-body').value.trim();
      const msgEl   = document.getElementById('support-form-msg');
      const btn     = document.getElementById('support-submit-btn');
      if (!subject || !body) return;
      btn.disabled = true;
      msgEl.textContent = '';
      try {
        let attachment_url = null;
        if (_initMsgImg) {
          msgEl.textContent = 'Uploading image…';
          attachment_url = await uploadSupImg(_initMsgImg.file);
          URL.revokeObjectURL(_initMsgImg.previewUrl);
          _initMsgImg = null;
          const prev = document.getElementById('support-init-imgpreview');
          if (prev) prev.style.display = 'none';
        }
        await apiFetch('POST', '/api/support/messages', { subject, body, attachment_url });
        document.getElementById('support-subject').value = '';
        document.getElementById('support-body').value    = '';
        msgEl.style.color = 'var(--success)';
        msgEl.textContent = 'Message sent! Admin will reply soon.';
        setTimeout(() => { msgEl.textContent = ''; }, 4000);
        await loadMemberThreads();
      } catch (err) {
        msgEl.style.color = 'var(--danger)';
        msgEl.textContent = err.message;
      }
      btn.disabled = false;
    });
  }

  document.querySelectorAll('.sup-filter-btn').forEach(btn => {
    btn.addEventListener('click', function () {
      document.querySelectorAll('.sup-filter-btn').forEach(b => b.classList.remove('sup-filter-active'));
      this.classList.add('sup-filter-active');
      _supAdminFilter = this.dataset.status;
      loadAdminSupportList();
    });
  });

  // Poll every 10 seconds for live feel
  if (_supPollTimer) clearInterval(_supPollTimer);
  _supPollTimer = setInterval(() => {
    if (userRole === 'admin') {
      // Always refresh badge count even when not on support page
      apiFetch('GET', '/api/admin/support/messages/count')
        .then(d => updateSupportBadge(d.open || 0))
        .catch(() => {});
      const page = document.getElementById('page-support');
      if (page && page.classList.contains('active')) loadAdminSupportList();
    } else {
      const page = document.getElementById('page-support');
      if (page && page.classList.contains('active')) loadMemberThreads();
    }
  }, 10000);
}

// ── Duplicates ────────────────────────────────────────────────────────────────

async function mergeAllDuplicates() {
  const btn = document.getElementById('dup-merge-all-btn');
  const files  = btn.dataset.files || '?';
  const wasted = formatBytes(parseInt(btn.dataset.wasted || '0', 10));
  if (!confirm(
    `Auto-clean ALL duplicate groups?\n\n` +
    `• In each group the copy with the MOST downloads is kept (ties → most views, then oldest)\n` +
    `• All other copies (${files} file(s)) are deleted from storage — frees ${wasted}\n` +
    `• Every deleted copy's share link permanently redirects to the kept file\n\n` +
    `This cannot be undone.`
  )) return;

  btn.disabled = true;
  btn.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> Cleaning up…';
  try {
    const res = await apiFetch('POST', '/api/admin/duplicates/merge-all');
    alert(`Done — deleted ${res.merged} duplicate(s) across ${res.groups} group(s), freed ${formatBytes(res.freed_bytes)}.`);
    loadDuplicatesPage();
    loadDashboard();
  } catch (e) {
    btn.disabled = false;
    alert('Error: ' + e.message);
    loadDuplicatesPage();
  }
}

async function loadDuplicatesPage() {
  const list = document.getElementById('dup-list');
  const statsDiv = document.getElementById('dup-stats');
  const mergeAllBtn = document.getElementById('dup-merge-all-btn');
  list.innerHTML = '<p style="padding:2rem;color:var(--muted);font-size:.875rem;text-align:center"><i class="fa-solid fa-spinner fa-spin"></i> Scanning for duplicates…</p>';
  statsDiv.style.display = 'none';
  if (mergeAllBtn) mergeAllBtn.style.display = 'none';

  let data;
  try {
    data = await apiFetch('GET', '/api/admin/duplicates');
  } catch (e) {
    list.innerHTML = `<p style="padding:2rem;color:var(--danger);text-align:center">${e.message}</p>`;
    return;
  }

  if (mergeAllBtn && !mergeAllBtn._wired) {
    mergeAllBtn._wired = true;
    mergeAllBtn.addEventListener('click', mergeAllDuplicates);
  }

  if (!data.groups.length) {
    list.innerHTML = `
      <div style="text-align:center;padding:3rem 2rem;color:var(--muted)">
        <i class="fa-solid fa-circle-check" style="font-size:2.5rem;color:#22c55e;display:block;margin-bottom:.75rem"></i>
        <strong style="color:var(--text)">No duplicates found!</strong><br>
        <span style="font-size:.875rem">Your storage is clean — every file is unique.</span>
      </div>`;
    return;
  }

  // Stats
  document.getElementById('dup-stat-groups').textContent  = data.total_groups.toLocaleString();
  document.getElementById('dup-stat-wasted').textContent  = formatBytes(data.total_wasted_bytes);
  document.getElementById('dup-stat-files').textContent   = data.total_duplicate_files.toLocaleString();
  statsDiv.style.display = '';

  if (mergeAllBtn) {
    mergeAllBtn.style.display = '';
    mergeAllBtn.innerHTML =
      `<i class="fa-solid fa-wand-magic-sparkles"></i> Delete all ${data.total_duplicate_files.toLocaleString()} duplicates (free ${formatBytes(data.total_wasted_bytes)})`;
    mergeAllBtn.dataset.wasted = data.total_wasted_bytes;
    mergeAllBtn.dataset.files  = data.total_duplicate_files;
  }

  list.innerHTML = '';

  data.groups.forEach(group => {
    const card = document.createElement('div');
    card.className = 'card';
    card.style.marginBottom = '1.5rem';

    // Group header
    const hdr = document.createElement('div');
    hdr.className = 'card-header';
    hdr.style.cssText = 'display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:.5rem';
    const matchLabel = group.match_type === 'content'
      ? '<span title="Identical file content"><i class="fa-solid fa-fingerprint"></i> identical content</span>'
      : '<span title="Exact same byte size and a matching title — likely the same file even with a different filename"><i class="fa-solid fa-file-signature"></i> same size &amp; title</span>';
    const allIds = group.files.map(f => f.id).join(',');
    hdr.innerHTML = `
      <span>
        <i class="fa-solid fa-copy" style="color:#f59e0b;margin-right:.4rem"></i>
        <strong>${group.count} copies</strong>
        <span style="color:var(--muted);font-size:.8rem;margin-left:.75rem">
          · <span style="color:#ef4444">${formatBytes(group.wasted_bytes)} wasted</span>
          · ${matchLabel}
        </span>
      </span>
      <span style="color:var(--muted);font-size:.78rem">Click <b>Keep this one</b> on the file to keep — the rest are deleted &amp; redirected to it.</span>`;
    card.appendChild(hdr);

    // Table
    const wrap = document.createElement('div');
    wrap.style.overflowX = 'auto';
    const table = document.createElement('table');
    table.className = 'files-table';
    table.innerHTML = `
      <thead>
        <tr>
          <th>File</th>
          <th>Uploader</th>
          <th>Uploaded</th>
          <th>Downloads</th>
          <th>Views</th>
          <th>Share Link</th>
          <th>Action</th>
        </tr>
      </thead>
      <tbody></tbody>`;
    const tbody = table.querySelector('tbody');

    group.files.forEach((file, idx) => {
      const isKeep = idx === 0;
      const tr = document.createElement('tr');
      if (isKeep) tr.style.background = 'rgba(34,197,94,.06)';

      const date = file.completed_at ? new Date(file.completed_at).toLocaleDateString() : '—';
      tr.innerHTML = `
        <td class="tf-name" style="max-width:220px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap" title="${escHtml(file.filename)}">
          ${isKeep ? '<i class="fa-solid fa-shield-halved" style="color:#22c55e;margin-right:.35rem" title="Recommended to keep"></i>' : ''}
          ${escHtml(file.filename)}
          ${isKeep ? '<span style="font-size:.68rem;font-weight:700;background:#dcfce7;color:#166534;padding:.15rem .4rem;border-radius:4px;margin-left:.4rem">KEEP</span>' : ''}
        </td>
        <td style="white-space:nowrap">${escHtml(file.uploaded_by)}</td>
        <td style="white-space:nowrap">${date}</td>
        <td style="white-space:nowrap">${file.downloads.toLocaleString()}</td>
        <td style="white-space:nowrap">${file.views.toLocaleString()}</td>
        <td><a href="/f/${file.share_id}" target="_blank" style="font-size:.8rem;font-family:monospace">/f/${file.share_id}</a></td>
        <td style="white-space:nowrap;display:flex;gap:.4rem;flex-wrap:wrap">
          <button class="btn-primary btn-sm dup-keep-btn"
            data-keep-share="${file.share_id}"
            data-keep-id="${file.id}"
            data-all-ids="${allIds}"
            data-filename="${escHtml(file.filename)}"
            data-count="${group.count - 1}">
            <i class="fa-solid fa-shield-halved"></i> Keep this one
          </button>
          <button class="btn-sm dup-ignore-btn"
            data-file-id="${file.id}"
            data-filename="${escHtml(file.filename)}">
            <i class="fa-solid fa-eye-slash"></i> Not a Duplicate
          </button>
        </td>`;
      tbody.appendChild(tr);
    });

    wrap.appendChild(table);
    card.appendChild(wrap);
    list.appendChild(card);
  });

  // Wire up "Keep this one" buttons — delete & redirect every OTHER copy to it
  list.querySelectorAll('.dup-keep-btn').forEach(btn => {
    btn.addEventListener('click', async () => {
      const keepShare = btn.dataset.keepShare;
      const keepId    = btn.dataset.keepId;
      const filename  = btn.dataset.filename;
      const others    = (btn.dataset.allIds || '').split(',').filter(id => id && id !== keepId);
      if (!others.length) return;
      if (!confirm(
        `Keep this file and delete the other ${others.length} copy(ies)?\n\n` +
        `Keeping: ${filename}\n/f/${keepShare}\n\n` +
        `• The other ${others.length} file(s) are removed from storage\n` +
        `• Their share links permanently redirect to the kept file\n\n` +
        `This cannot be undone.`
      )) return;

      btn.disabled = true;
      btn.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> Working…';
      try {
        const res = await apiFetch('POST', '/api/admin/duplicates/merge-group',
          { keep_share_id: keepShare, file_ids: others });
        if (res.merged < others.length) {
          alert(`Deleted ${res.merged} of ${others.length}. Some were skipped (not confirmed duplicates of the kept file).`);
        }
        loadDuplicatesPage();
        loadDashboard();
      } catch (e) {
        btn.disabled = false;
        btn.innerHTML = '<i class="fa-solid fa-shield-halved"></i> Keep this one';
        alert('Error: ' + e.message);
      }
    });
  });

  // Wire up "Not a Duplicate" (ignore) buttons
  list.querySelectorAll('.dup-ignore-btn').forEach(btn => {
    btn.addEventListener('click', async () => {
      const { fileId, filename } = btn.dataset;
      if (!confirm(`Mark "${filename}" as Not a Duplicate?\n\nThis file will be hidden from the duplicates scanner. You can undo this from the Ignored Files section below.`)) return;
      btn.disabled = true;
      btn.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i>';
      try {
        await apiFetch('POST', `/api/admin/files/${fileId}/ignore-duplicate`);
        loadDuplicatesPage();
      } catch (e) {
        btn.disabled = false;
        btn.innerHTML = '<i class="fa-solid fa-eye-slash"></i> Not a Duplicate';
        alert('Error: ' + e.message);
      }
    });
  });

  // Ignored files section
  await renderIgnoredFiles(list);
}

async function renderIgnoredFiles(container) {
  let ignored;
  try { ignored = await apiFetch('GET', '/api/admin/duplicates/excluded'); }
  catch { return; }
  if (!ignored.length) return;

  const section = document.createElement('div');
  section.style.marginTop = '2rem';

  const toggle = document.createElement('button');
  toggle.className = 'btn-sm';
  toggle.style.marginBottom = '1rem';
  toggle.innerHTML = `<i class="fa-solid fa-eye-slash"></i> Show ${ignored.length} ignored file${ignored.length !== 1 ? 's' : ''}`;

  const body = document.createElement('div');
  body.hidden = true;

  const card = document.createElement('div');
  card.className = 'card';
  const hdr = document.createElement('div');
  hdr.className = 'card-header';
  hdr.innerHTML = '<i class="fa-solid fa-eye-slash" style="color:var(--muted);margin-right:.4rem"></i> Ignored Files (excluded from duplicate detection)';
  card.appendChild(hdr);

  const wrap = document.createElement('div');
  wrap.style.overflowX = 'auto';
  const table = document.createElement('table');
  table.className = 'files-table';
  table.innerHTML = `
    <thead><tr><th>File</th><th>Uploader</th><th>Uploaded</th><th>Share Link</th><th>Action</th></tr></thead>
    <tbody></tbody>`;
  const tbody = table.querySelector('tbody');

  ignored.forEach(file => {
    const tr = document.createElement('tr');
    const date = file.completed_at ? new Date(file.completed_at).toLocaleDateString() : '—';
    tr.innerHTML = `
      <td class="tf-name" style="max-width:260px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap" title="${escHtml(file.filename)}">${escHtml(file.filename)}</td>
      <td>${escHtml(file.uploaded_by)}</td>
      <td style="white-space:nowrap">${date}</td>
      <td><a href="/f/${file.share_id}" target="_blank" style="font-size:.8rem;font-family:monospace">/f/${file.share_id}</a></td>
      <td>
        <button class="btn-sm dup-unignore-btn" data-file-id="${file.id}" data-filename="${escHtml(file.filename)}">
          <i class="fa-solid fa-rotate-left"></i> Restore to Scanner
        </button>
      </td>`;
    tbody.appendChild(tr);
  });

  wrap.appendChild(table);
  card.appendChild(wrap);
  body.appendChild(card);

  toggle.addEventListener('click', () => {
    body.hidden = !body.hidden;
    toggle.innerHTML = body.hidden
      ? `<i class="fa-solid fa-eye-slash"></i> Show ${ignored.length} ignored file${ignored.length !== 1 ? 's' : ''}`
      : `<i class="fa-solid fa-eye"></i> Hide ignored files`;
  });

  body.querySelectorAll('.dup-unignore-btn').forEach(btn => {
    btn.addEventListener('click', async () => {
      btn.disabled = true;
      btn.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i>';
      try {
        await apiFetch('POST', `/api/admin/files/${btn.dataset.fileId}/unignore-duplicate`);
        loadDuplicatesPage();
      } catch (e) {
        btn.disabled = false;
        btn.innerHTML = '<i class="fa-solid fa-rotate-left"></i> Restore to Scanner';
        alert('Error: ' + e.message);
      }
    });
  });

  section.appendChild(toggle);
  section.appendChild(body);
  container.appendChild(section);
}

// ── File Manager ──────────────────────────────────────────────────────────────

let fmAllFiles = [];
let fmPage = 1;
let fmView = 'grid';
let fmDeleteTarget = null;
let fmRenameTarget = null;
const FM_PER_PAGE = 30;

const FM_CATS = {
  archive: ['zip','rar','gz','tar','7z','bz2','xz','tgz','lz4','zst'],
  video:   ['mp4','mkv','avi','mov','webm','flv','wmv','m4v','ts','vob'],
  audio:   ['mp3','wav','flac','aac','ogg','m4a','wma','opus','aiff'],
  image:   ['jpg','jpeg','png','gif','webp','svg','bmp','tiff','ico','avif','heic'],
  doc:     ['pdf','doc','docx','xls','xlsx','csv','ppt','pptx','txt','md','rtf','odt','ods'],
  app:     ['exe','msi','dmg','iso','apk','nsp','xci','rom','deb','pkg','run','bin','ipa'],
};

function fmGetCat(filename) {
  const ext = (filename || '').split('.').pop().toLowerCase();
  for (const [cat, exts] of Object.entries(FM_CATS)) {
    if (exts.includes(ext)) return cat;
  }
  return 'other';
}

async function loadFileManagerPage() {
  const grid    = document.getElementById('fm-grid');
  const statusEl = document.getElementById('fm-status');
  grid.innerHTML = '<p style="padding:2rem;color:var(--muted);font-size:.875rem;text-align:center"><i class="fa-solid fa-spinner fa-spin"></i> Loading files…</p>';
  statusEl.textContent = '';

  try {
    fmAllFiles = await apiFetch('GET', '/api/files');
  } catch (e) {
    grid.innerHTML = `<p style="padding:2rem;color:#ef4444;text-align:center"><i class="fa-solid fa-triangle-exclamation"></i> ${escHtml(e.message)}</p>`;
    return;
  }

  fmPage = 1;

  if (!document.getElementById('fm-search')._fmInit) {
    document.getElementById('fm-search')._fmInit = true;

    document.getElementById('fm-search').addEventListener('input', () => { fmPage = 1; renderFmGrid(); });
    document.getElementById('fm-sort').addEventListener('change', () => { fmPage = 1; renderFmGrid(); });

    document.querySelectorAll('#fm-tabs .fm-tab').forEach(btn => {
      btn.addEventListener('click', () => {
        document.querySelectorAll('#fm-tabs .fm-tab').forEach(b => b.classList.remove('active'));
        btn.classList.add('active');
        fmPage = 1;
        renderFmGrid();
      });
    });

    document.getElementById('fm-view-grid').addEventListener('click', () => {
      fmView = 'grid';
      document.getElementById('fm-view-grid').classList.add('active');
      document.getElementById('fm-view-list').classList.remove('active');
      document.getElementById('fm-grid').classList.remove('list-view');
      renderFmGrid();
    });

    document.getElementById('fm-view-list').addEventListener('click', () => {
      fmView = 'list';
      document.getElementById('fm-view-list').classList.add('active');
      document.getElementById('fm-view-grid').classList.remove('active');
      document.getElementById('fm-grid').classList.add('list-view');
      renderFmGrid();
    });

    document.querySelectorAll('#fm-redirect-opts .fm-radio-opt').forEach(opt => {
      opt.addEventListener('click', () => {
        document.querySelectorAll('#fm-redirect-opts .fm-radio-opt').forEach(o => o.classList.remove('selected'));
        opt.classList.add('selected');
        opt.querySelector('input[type=radio]').checked = true;
        const val = opt.dataset.val;
        document.getElementById('fm-redirect-file-panel').style.display = val === 'file' ? '' : 'none';
        document.getElementById('fm-redirect-url-panel').style.display  = val === 'url'  ? '' : 'none';
      });
    });

    document.getElementById('fm-redirect-file-search').addEventListener('input', fmSearchRedirectFiles);
  }

  renderFmGrid();
}

function fmGetFiltered() {
  const search = (document.getElementById('fm-search').value || '').toLowerCase().trim();
  const cat    = (document.querySelector('#fm-tabs .fm-tab.active') || {}).dataset?.cat ?? '';
  const sort   = document.getElementById('fm-sort').value || 'newest';

  let files = fmAllFiles.filter(f => {
    if (search && !f.filename.toLowerCase().includes(search)) return false;
    if (cat && fmGetCat(f.filename) !== cat) return false;
    return true;
  });

  files.sort((a, b) => {
    if (sort === 'newest')    return new Date(b.completed_at) - new Date(a.completed_at);
    if (sort === 'oldest')    return new Date(a.completed_at) - new Date(b.completed_at);
    if (sort === 'largest')   return b.file_size - a.file_size;
    if (sort === 'smallest')  return a.file_size - b.file_size;
    if (sort === 'name')      return a.filename.localeCompare(b.filename);
    if (sort === 'downloads') return (b.downloads || 0) - (a.downloads || 0);
    return 0;
  });

  return files;
}

function renderFmGrid() {
  const grid       = document.getElementById('fm-grid');
  const statusEl   = document.getElementById('fm-status');
  const pagination = document.getElementById('fm-pagination');

  const filtered   = fmGetFiltered();
  const total      = filtered.length;
  const totalPages = Math.ceil(total / FM_PER_PAGE) || 1;
  if (fmPage > totalPages) fmPage = totalPages;

  const slice = filtered.slice((fmPage - 1) * FM_PER_PAGE, fmPage * FM_PER_PAGE);

  statusEl.textContent = total === fmAllFiles.length
    ? `${total.toLocaleString()} files`
    : `${total.toLocaleString()} of ${fmAllFiles.length.toLocaleString()} files`;

  if (!slice.length) {
    grid.innerHTML = '<p style="padding:2rem;color:var(--muted);font-size:.875rem;text-align:center"><i class="fa-solid fa-magnifying-glass"></i> No files match your search</p>';
    pagination.innerHTML = '';
    return;
  }

  grid.innerHTML = slice.map(f => {
    const uploaderStr = f.uploaded_by
      ? `<span><i class="fa-solid fa-user" style="font-size:.68rem"></i> ${escHtml(f.uploaded_by)}</span>`
      : '';
    const openBtn    = f.share_url
      ? `<a href="${f.share_url}" target="_blank" class="btn-primary-sm" title="Open file page"><i class="fa-solid fa-arrow-up-right-from-square"></i></a>`
      : '';
    const renameBtn   = `<button class="btn-sm" onclick="openFmRenameModal('${f.id}')" title="Rename"><i class="fa-solid fa-pen-to-square"></i></button>`;
    const renameBtnSm = `<button class="btn-sm" onclick="openFmRenameModal('${f.id}')" title="Rename"><i class="fa-solid fa-pen-to-square"></i></button>`;
    const hideTitle   = f.hidden ? 'Unhide — make public again' : 'Hide — block all public access (DMCA)';
    const hideIcon    = f.hidden ? 'fa-eye' : 'fa-eye-slash';
    const hideBtn     = `<button class="btn-sm${f.hidden ? ' fm-hide-active' : ''}" onclick="fmToggleHide('${f.id}')" title="${hideTitle}"><i class="fa-solid ${hideIcon}"></i></button>`;
    const delBtn      = `<button class="btn-danger" onclick="openFmDeleteModal('${f.id}')"><i class="fa-solid fa-trash-can"></i> Delete</button>`;
    const delBtnSm    = `<button class="btn-danger" style="padding:.35rem .65rem" onclick="openFmDeleteModal('${f.id}')"><i class="fa-solid fa-trash-can"></i></button>`;
    const hiddenBadge = f.hidden
      ? `<span class="fm-hidden-badge" title="${f.hidden_redirect_url ? 'Redirects to: ' + escHtml(f.hidden_redirect_url) : 'Shows 404'}"><i class="fa-solid fa-eye-slash"></i> Hidden${f.hidden_redirect_url ? ' →' : ''}</span>`
      : '';
    const hiddenCls   = f.hidden ? ' fm-card-hidden' : '';

    if (fmView === 'list') {
      return `
        <div class="fm-card fm-card-list${hiddenCls}">
          <div class="fm-card-icon">${fileIcon(f.filename)}</div>
          <div class="fm-card-body">
            <div class="fm-card-title">${escHtml(f.filename)} ${hiddenBadge}</div>
            <div class="fm-card-meta">
              <span>${formatBytes(f.file_size)}</span>
              ${uploaderStr}
              <span>${formatDate(f.completed_at)}</span>
              <span><i class="fa-solid fa-eye" style="font-size:.68rem"></i> ${f.views}</span>
              <span><i class="fa-solid fa-download" style="font-size:.68rem"></i> ${f.downloads}</span>
            </div>
          </div>
          <div class="fm-card-actions">${openBtn}${renameBtnSm}${hideBtn}${delBtnSm}</div>
        </div>`;
    }

    return `
      <div class="fm-card${hiddenCls}">
        <div class="fm-card-head">
          <div class="fm-card-icon">${fileIcon(f.filename)}</div>
          <div style="min-width:0;flex:1">
            <div class="fm-card-title">${escHtml(f.filename)} ${hiddenBadge}</div>
            <div class="fm-card-meta">
              <span>${formatBytes(f.file_size)}</span>
              ${uploaderStr}
            </div>
          </div>
        </div>
        <div class="fm-card-stats">
          <span><i class="fa-solid fa-eye" style="font-size:.7rem"></i> ${f.views} views</span>
          <span><i class="fa-solid fa-download" style="font-size:.7rem"></i> ${f.downloads} dl</span>
          <span style="margin-left:auto">${formatDate(f.completed_at)}</span>
        </div>
        <div class="fm-card-actions">
          ${f.share_url ? `<a href="${f.share_url}" target="_blank" class="btn-primary-sm" style="flex:1;text-align:center"><i class="fa-solid fa-arrow-up-right-from-square"></i> Open</a>` : ''}
          ${renameBtn}
          ${hideBtn}
          ${delBtn}
        </div>
      </div>`;
  }).join('');

  if (totalPages <= 1) { pagination.innerHTML = ''; return; }

  let pHtml = `<button class="fm-page-btn" onclick="fmGoPage(${fmPage - 1})" ${fmPage <= 1 ? 'disabled' : ''}>&#8249; Prev</button>`;
  const start = Math.max(1, fmPage - 2);
  const end   = Math.min(totalPages, fmPage + 2);
  if (start > 1) pHtml += `<button class="fm-page-btn" onclick="fmGoPage(1)">1</button>${start > 2 ? '<span style="color:var(--muted);padding:0 .25rem">…</span>' : ''}`;
  for (let p = start; p <= end; p++) {
    pHtml += `<button class="fm-page-btn${p === fmPage ? ' active' : ''}" onclick="fmGoPage(${p})">${p}</button>`;
  }
  if (end < totalPages) pHtml += `${end < totalPages - 1 ? '<span style="color:var(--muted);padding:0 .25rem">…</span>' : ''}<button class="fm-page-btn" onclick="fmGoPage(${totalPages})">${totalPages}</button>`;
  pHtml += `<button class="fm-page-btn" onclick="fmGoPage(${fmPage + 1})" ${fmPage >= totalPages ? 'disabled' : ''}>Next &#8250;</button>`;
  pagination.innerHTML = pHtml;
}

function fmGoPage(p) {
  fmPage = p;
  renderFmGrid();
  document.getElementById('main').scrollTop = 0;
}

let fmHideTarget = null;

function fmToggleHide(id) {
  // Always open the modal — hiding, editing the redirect, or unhiding
  fmHideTarget = fmAllFiles.find(x => x.id === id) || null;
  if (!fmHideTarget) return;
  const isHidden = !!fmHideTarget.hidden;
  document.getElementById('fm-hide-filename').textContent = fmHideTarget.filename;
  document.getElementById('fm-hide-url').value = fmHideTarget.hidden_redirect_url || '';
  document.getElementById('fm-hide-err').textContent = '';
  document.getElementById('fm-hide-title').textContent = isHidden ? 'Hidden File (DMCA)' : 'Hide File (DMCA)';
  document.getElementById('fm-hide-save').innerHTML = isHidden
    ? '<i class="fa-solid fa-floppy-disk"></i> Update redirect'
    : '<i class="fa-solid fa-eye-slash"></i> Hide file';
  document.getElementById('fm-hide-unhide').style.display = isHidden ? '' : 'none';
  document.getElementById('fm-hide-modal').style.display = 'flex';
  setTimeout(() => document.getElementById('fm-hide-url').focus(), 50);
}

function closeFmHideModal() {
  document.getElementById('fm-hide-modal').style.display = 'none';
  fmHideTarget = null;
}

async function _fmHideApply(hidden) {
  if (!fmHideTarget) return;
  const id  = fmHideTarget.id;
  const url = document.getElementById('fm-hide-url').value.trim();
  const err = document.getElementById('fm-hide-err');
  err.textContent = '';
  if (hidden && url && !/^https?:\/\//i.test(url)) {
    err.textContent = 'Redirect URL must start with http:// or https://';
    return;
  }
  try {
    const res = await apiFetch('POST', `/api/admin/files/${id}/hide`,
      { hidden, redirect_url: hidden ? (url || null) : null });
    fmAllFiles = fmAllFiles.map(x => x.id === id
      ? { ...x, hidden: res.hidden, hidden_redirect_url: res.redirect_url || '' } : x);
    closeFmHideModal();
    renderFmGrid();
  } catch (e) {
    err.textContent = e.message;
  }
}

function confirmFmHide()  { _fmHideApply(true); }
function fmUnhide()       { _fmHideApply(false); }

function openFmDeleteModal(id) {
  fmDeleteTarget = fmAllFiles.find(f => f.id === id) || null;
  if (!fmDeleteTarget) return;
  document.getElementById('fm-modal-filename').textContent = fmDeleteTarget.filename;
  document.getElementById('fm-modal-err').textContent = '';
  document.querySelectorAll('#fm-redirect-opts .fm-radio-opt').forEach(o => o.classList.remove('selected'));
  document.querySelector('#fm-redirect-opts .fm-radio-opt[data-val="none"]').classList.add('selected');
  document.querySelector('#fm-redirect-opts input[value="none"]').checked = true;
  document.getElementById('fm-redirect-file-panel').style.display = 'none';
  document.getElementById('fm-redirect-url-panel').style.display  = 'none';
  document.getElementById('fm-redirect-file-search').value        = '';
  document.getElementById('fm-redirect-file-results').innerHTML   = '';
  document.getElementById('fm-redirect-file-id').value            = '';
  document.getElementById('fm-redirect-file-selected').textContent = '';
  document.getElementById('fm-redirect-url-input').value          = '';
  const btn = document.getElementById('fm-modal-confirm');
  btn.disabled = false;
  btn.innerHTML = '<i class="fa-solid fa-trash-can"></i> Delete File';
  document.getElementById('fm-delete-modal').style.display = 'flex';
}

function closeFmDeleteModal() {
  document.getElementById('fm-delete-modal').style.display = 'none';
  fmDeleteTarget = null;
}

function openFmRenameModal(id) {
  fmRenameTarget = fmAllFiles.find(f => f.id === id) || null;
  if (!fmRenameTarget) return;
  const input = document.getElementById('fm-rename-input');
  input.value = fmRenameTarget.filename;
  document.getElementById('fm-rename-err').textContent = '';
  const btn = document.getElementById('fm-rename-confirm');
  btn.disabled = false;
  btn.innerHTML = '<i class="fa-solid fa-floppy-disk"></i> Save';
  document.getElementById('fm-rename-modal').style.display = 'flex';
  setTimeout(() => { input.focus(); input.select(); }, 50);
}

function closeFmRenameModal() {
  document.getElementById('fm-rename-modal').style.display = 'none';
  fmRenameTarget = null;
}

async function confirmFmRename() {
  if (!fmRenameTarget) return;
  const input = document.getElementById('fm-rename-input');
  const errEl = document.getElementById('fm-rename-err');
  const btn   = document.getElementById('fm-rename-confirm');
  const newName = input.value.trim();
  errEl.textContent = '';

  if (!newName) { errEl.textContent = 'Filename cannot be empty.'; return; }
  if (newName === fmRenameTarget.filename) { closeFmRenameModal(); return; }

  btn.disabled = true;
  btn.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> Saving…';

  try {
    const res = await apiFetch('POST', `/api/admin/files/${fmRenameTarget.id}/rename`, { filename: newName });
    const targetId = fmRenameTarget.id;
    fmAllFiles = fmAllFiles.map(f => f.id === targetId ? { ...f, filename: res.filename } : f);
    closeFmRenameModal();
    renderFmGrid();
  } catch (e) {
    errEl.textContent = e.message;
    btn.disabled = false;
    btn.innerHTML = '<i class="fa-solid fa-floppy-disk"></i> Save';
  }
}


// ── Member rename (My Files) ──────────────────────────────────────────────────

let _memberRenameTarget = null;  // { id, tr }

function openMemberRenameModal(fileId, currentName, tr) {
  _memberRenameTarget = { id: fileId, tr };
  const input = document.getElementById('member-rename-input');
  input.value = currentName;
  document.getElementById('member-rename-err').textContent = '';
  const btn = document.getElementById('member-rename-confirm');
  btn.disabled = false;
  btn.innerHTML = '<i class="fa-solid fa-floppy-disk"></i> Save';
  document.getElementById('member-rename-modal').style.display = 'flex';
  setTimeout(() => { input.focus(); input.select(); }, 50);
}

function closeMemberRenameModal() {
  document.getElementById('member-rename-modal').style.display = 'none';
  _memberRenameTarget = null;
}

async function confirmMemberRename() {
  if (!_memberRenameTarget) return;
  const input  = document.getElementById('member-rename-input');
  const errEl  = document.getElementById('member-rename-err');
  const btn    = document.getElementById('member-rename-confirm');
  const newName = input.value.trim();
  errEl.textContent = '';

  if (!newName) { errEl.textContent = 'Filename cannot be empty.'; return; }

  btn.disabled = true;
  btn.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> Saving…';

  try {
    const res = await apiFetch('POST', `/api/files/${_memberRenameTarget.id}/rename`, { filename: newName });
    // Update filename cell in the table row
    const nameSpan = _memberRenameTarget.tr.querySelector('.tf-name');
    if (nameSpan) nameSpan.textContent = res.filename;
    closeMemberRenameModal();
  } catch (e) {
    errEl.textContent = e.message;
    btn.disabled = false;
    btn.innerHTML = '<i class="fa-solid fa-floppy-disk"></i> Save';
  }
}

function fmSearchRedirectFiles() {
  const q       = document.getElementById('fm-redirect-file-search').value.toLowerCase().trim();
  const results = document.getElementById('fm-redirect-file-results');
  if (!q) { results.innerHTML = ''; return; }

  const matches = fmAllFiles
    .filter(f => f.id !== fmDeleteTarget?.id && f.filename.toLowerCase().includes(q))
    .slice(0, 8);

  if (!matches.length) {
    results.innerHTML = '<p style="padding:.5rem .75rem;font-size:.78rem;color:var(--muted)">No files found</p>';
    return;
  }

  results.innerHTML = matches.map(f => `
    <div class="fm-file-result" data-share-id="${f.share_id}" data-filename="${escHtml(f.filename)}">
      ${fileIcon(f.filename)}
      <span style="flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${escHtml(f.filename)}</span>
      <span class="fm-file-result-size">${formatBytes(f.file_size)}</span>
    </div>`).join('');

  results.querySelectorAll('.fm-file-result').forEach(el => {
    el.addEventListener('click', () => fmSelectRedirectFile(el.dataset.shareId, el.dataset.filename));
  });
}

function fmSelectRedirectFile(shareId, filename) {
  document.getElementById('fm-redirect-file-id').value            = shareId;
  document.getElementById('fm-redirect-file-selected').textContent = '✓ Selected: ' + filename;
  document.getElementById('fm-redirect-file-search').value        = filename;
  document.getElementById('fm-redirect-file-results').innerHTML   = '';
}

async function confirmFmDelete() {
  if (!fmDeleteTarget) return;
  const btn   = document.getElementById('fm-modal-confirm');
  const errEl = document.getElementById('fm-modal-err');
  errEl.textContent = '';

  const checked      = document.querySelector('#fm-redirect-opts input[name="fm-redirect"]:checked');
  const redirectType = checked ? checked.value : 'none';

  const body = { redirect_type: redirectType };
  if (redirectType === 'file') {
    const shareId = document.getElementById('fm-redirect-file-id').value.trim();
    if (!shareId) { errEl.textContent = 'Please select a target file first.'; return; }
    body.redirect_to_share_id = shareId;
  } else if (redirectType === 'url') {
    const url = document.getElementById('fm-redirect-url-input').value.trim();
    if (!url) { errEl.textContent = 'Please enter a redirect URL.'; return; }
    body.redirect_to_url = url;
  }

  btn.disabled = true;
  btn.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> Deleting…';

  try {
    const targetId = fmDeleteTarget.id;
    await apiFetch('POST', `/api/admin/files/${targetId}/delete`, body);
    fmAllFiles = fmAllFiles.filter(f => f.id !== targetId);
    closeFmDeleteModal();
    renderFmGrid();
  } catch (e) {
    errEl.textContent = e.message;
    btn.disabled = false;
    btn.innerHTML = '<i class="fa-solid fa-trash-can"></i> Delete File';
  }
}

// ── File Reports ──────────────────────────────────────────────────────────────

const RPT_REASON_LABELS = {
  not_downloading:  'Not Downloading',
  link_expired:     'Link / Token Expired',
  corrupt_or_wrong: 'File Corrupt or Wrong',
  other:            'Other',
};
const RPT_REASON_COLORS = {
  not_downloading:  '#ef4444',
  link_expired:     '#f59e0b',
  corrupt_or_wrong: '#8b5cf6',
  other:            '#64748b',
};

let rptActiveFilter = '';

async function loadFileReportsPage() {
  const listEl = document.getElementById('rpt-list');
  listEl.innerHTML = '<p style="padding:1.5rem;color:var(--muted);font-size:.875rem;text-align:center"><i class="fa-solid fa-spinner fa-spin"></i> Loading…</p>';

  if (!document.getElementById('rpt-list')._rptInit) {
    document.getElementById('rpt-list')._rptInit = true;
    document.querySelectorAll('.rpt-filter-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        rptActiveFilter = btn.dataset.status;
        document.querySelectorAll('.rpt-filter-btn').forEach(b => b.classList.remove('rpt-filter-active'));
        btn.classList.add('rpt-filter-active');
        loadFileReportsPage();
      });
    });
  }

  let data;
  try {
    data = await apiFetch('GET', `/api/admin/reports?status=${rptActiveFilter}`);
  } catch (e) {
    listEl.innerHTML = `<p style="padding:1.5rem;color:var(--danger)">${escHtml(e.message)}</p>`;
    return;
  }

  document.getElementById('rpt-stat-open').textContent     = data.open_count.toLocaleString();
  document.getElementById('rpt-stat-resolved').textContent = data.resolved_count.toLocaleString();

  // Update nav badge
  const badge = document.getElementById('rpt-nav-badge');
  if (badge) {
    badge.hidden = data.open_count === 0;
    badge.textContent = data.open_count;
  }

  if (!data.reports.length) {
    listEl.innerHTML = '<p style="padding:1.5rem;color:var(--muted);font-size:.875rem;text-align:center">No reports found.</p>';
    return;
  }

  listEl.innerHTML = data.reports.map(r => {
    const color = RPT_REASON_COLORS[r.reason] || '#64748b';
    const label = RPT_REASON_LABELS[r.reason] || r.reason;
    const isOpen = r.status === 'open';
    return `
      <div class="rpt-row" id="rpt-${r.id}">
        <div class="rpt-row-top">
          <span class="rpt-badge" style="background:${color}18;color:${color};border-color:${color}40">
            <i class="fa-solid fa-flag"></i> ${label}
          </span>
          <span class="rpt-filename" title="${escHtml(r.filename)}">${escHtml(r.filename)}</span>
          <span class="rpt-time">${formatDate(r.created_at)}</span>
          ${r.share_id ? `<a href="/f/${r.share_id}" target="_blank" class="btn-sm" style="font-size:.74rem;padding:.2rem .5rem">
            <i class="fa-solid fa-arrow-up-right-from-square"></i>
          </a>` : ''}
        </div>
        ${r.message ? `<div class="rpt-message"><i class="fa-solid fa-quote-left" style="font-size:.7rem;color:var(--muted)"></i> ${escHtml(r.message)}</div>` : ''}
        <div class="rpt-row-foot">
          ${r.ip ? `<span class="rpt-ip"><i class="fa-solid fa-network-wired" style="font-size:.7rem"></i> ${escHtml(r.ip)}</span>` : ''}
          <span class="rpt-status-badge ${isOpen ? 'rpt-open' : 'rpt-resolved'}">${isOpen ? 'Open' : 'Resolved'}</span>
          <button class="btn-sm ${isOpen ? 'rpt-resolve-btn' : 'rpt-reopen-btn'}"
            onclick="${isOpen ? `rptResolve('${r.id}')` : `rptReopen('${r.id}')`}"
            style="margin-left:auto">
            ${isOpen
              ? '<i class="fa-solid fa-circle-check"></i> Resolve'
              : '<i class="fa-solid fa-rotate-left"></i> Reopen'}
          </button>
        </div>
      </div>`;
  }).join('');
}

async function rptResolve(id) {
  await apiFetch('POST', `/api/admin/reports/${id}/resolve`);
  loadFileReportsPage();
}

async function rptReopen(id) {
  await apiFetch('POST', `/api/admin/reports/${id}/reopen`);
  loadFileReportsPage();
}

// ── Backlinks (admin) ─────────────────────────────────────────────────────────

let _blFilter = '';
let _blInit = false;

async function loadBacklinksPage() {
  const list = document.getElementById('bl-list');
  if (!_blInit) {
    _blInit = true;
    document.getElementById('bl-meta-save').addEventListener('click', saveBacklinkMeta);
    document.querySelectorAll('.bl-filter-btn').forEach(b => {
      b.addEventListener('click', () => {
        _blFilter = b.dataset.status;
        document.querySelectorAll('.bl-filter-btn').forEach(x => x.classList.remove('bl-filter-active'));
        b.classList.add('bl-filter-active');
        loadBacklinksPage();
      });
    });
  }
  list.innerHTML = '<p style="padding:1.5rem;color:var(--muted);font-size:.875rem;text-align:center"><i class="fa-solid fa-spinner fa-spin"></i> Loading…</p>';
  let data;
  try { data = await apiFetch('GET', '/api/admin/backlinks'); }
  catch (e) { list.innerHTML = `<p style="padding:1.5rem;color:var(--danger);text-align:center">${escHtml(e.message)}</p>`; return; }

  const m = data.meta || {};
  document.getElementById('bl-meta-da').value    = m.domain_authority  || '';
  document.getElementById('bl-meta-ref').value   = m.referring_domains || '';
  document.getElementById('bl-meta-bl').value    = m.backlinks         || '';
  document.getElementById('bl-meta-price').value = m.price_usd         || '';
  document.getElementById('bl-meta-addr').value  = m.usdt_address      || '';

  const all = data.requests || [];
  const pending = all.filter(r => r.status === 'pending').length;
  const badge = document.getElementById('bl-nav-badge');
  if (badge) { badge.hidden = pending === 0; badge.textContent = pending; }

  const rows = _blFilter ? all.filter(r => r.status === _blFilter) : all;
  if (!rows.length) {
    list.innerHTML = '<p style="padding:1.5rem;color:var(--muted);font-size:.875rem;text-align:center">No requests.</p>';
    return;
  }

  const badgeCls = { pending: 'ad-off', approved: 'ad-on', rejected: 'ad-off' };
  list.innerHTML = `
    <table class="files-table"><thead><tr>
      <th>Domain</th><th>Contact</th><th>Payment</th><th>Submitted</th><th>Status</th><th>Actions</th>
    </tr></thead><tbody>${rows.map(r => `
      <tr>
        <td class="tf-name" style="max-width:220px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">
          <a href="${escHtml(r.domain)}" target="_blank" rel="noopener" style="color:var(--primary)">${escHtml(r.name || r.domain)}</a>
          <div style="font-size:.72rem;color:var(--muted)">${escHtml(r.domain)}</div>
        </td>
        <td style="font-size:.82rem">${r.contact ? escHtml(r.contact) : '<span style="color:var(--muted)">—</span>'}</td>
        <td>${r.screenshot_url ? `<a href="${escHtml(r.screenshot_url)}" target="_blank" rel="noopener" class="btn-sm">View</a>` : '<span style="color:var(--muted)">—</span>'}</td>
        <td style="white-space:nowrap;font-size:.82rem">${formatDate(r.created_at)}</td>
        <td><span class="ad-status ${badgeCls[r.status] || ''}">${r.status}</span></td>
        <td class="tf-actions" style="white-space:nowrap;display:flex;gap:.35rem;flex-wrap:wrap">
          ${r.status !== 'approved' ? `<button class="btn-share" onclick="setBacklinkStatus('${r.id}','approved')">Approve</button>` : ''}
          ${r.status !== 'rejected' ? `<button class="btn-sm" onclick="setBacklinkStatus('${r.id}','rejected')">Reject</button>` : ''}
          <button class="btn-delete" onclick="deleteBacklink('${r.id}','${escHtml((r.name||r.domain)).replace(/'/g,"\\'")}')">Delete</button>
        </td>
      </tr>`).join('')}</tbody></table>`;
}

async function saveBacklinkMeta() {
  const msg = document.getElementById('bl-meta-msg');
  msg.textContent = '';
  try {
    await apiFetch('POST', '/api/admin/backlinks/meta', {
      domain_authority:  document.getElementById('bl-meta-da').value.trim(),
      referring_domains: document.getElementById('bl-meta-ref').value.trim(),
      backlinks:         document.getElementById('bl-meta-bl').value.trim(),
      price_usd:         document.getElementById('bl-meta-price').value.trim(),
      usdt_address:      document.getElementById('bl-meta-addr').value.trim(),
    });
    msg.style.color = 'var(--success)'; msg.textContent = 'Saved!';
    setTimeout(() => { msg.textContent = ''; }, 2500);
  } catch (e) { msg.style.color = 'var(--danger)'; msg.textContent = e.message; }
}

async function setBacklinkStatus(id, status) {
  try { await apiFetch('POST', `/api/admin/backlinks/${id}/status`, { status }); loadBacklinksPage(); }
  catch (e) { alert('Failed: ' + e.message); }
}

async function deleteBacklink(id, label) {
  if (!confirm(`Delete the request for "${label}"?`)) return;
  try { await apiFetch('DELETE', `/api/admin/backlinks/${id}`); loadBacklinksPage(); }
  catch (e) { alert('Failed: ' + e.message); }
}

// ── Page navigation ───────────────────────────────────────────────────────────

const ADMIN_PAGES = ['dashboard', 'ads', 'storage', 'downloads', 'team', 'requests', 'duplicates', 'filemanager', 'cleanup', 'filereports', 'backlinks', 'referrers', 'popup', 'rotation', 'live', 'extlinks', 'extension'];
// 'support' is visible to both roles — intentionally not in ADMIN_PAGES

function applyRoleUI() {
  ADMIN_PAGES.forEach(page => {
    const btn = document.querySelector(`.nav-item[data-page="${page}"]`);
    if (btn) btn.style.display = userRole === 'admin' ? '' : 'none';
  });
  // Role may have just been corrected from the optimistic 'admin' — re-sync the
  // upload page's admin control + paused banner if it's the visible page.
  const upPage = document.getElementById('page-upload');
  if (upPage && upPage.classList.contains('active')) refreshUploadControls();
}

// ── Mobile drawer navigation ────────────────────────────────────────────────
function openMobileNav() {
  const sb = document.getElementById('sidebar'), bd = document.getElementById('sidebar-backdrop');
  if (sb) sb.classList.add('open');
  if (bd) bd.classList.add('show');
}
function closeMobileNav() {
  const sb = document.getElementById('sidebar'), bd = document.getElementById('sidebar-backdrop');
  if (sb) sb.classList.remove('open');
  if (bd) bd.classList.remove('show');
}
function initMobileNav() {
  const toggle = document.getElementById('menu-toggle');
  const bd = document.getElementById('sidebar-backdrop');
  const sb = document.getElementById('sidebar');
  if (toggle) toggle.addEventListener('click', () => {
    (sb && sb.classList.contains('open')) ? closeMobileNav() : openMobileNav();
  });
  if (bd) bd.addEventListener('click', closeMobileNav);
  document.addEventListener('keydown', e => { if (e.key === 'Escape') closeMobileNav(); });
}

function showPage(page) {
  // Redirect members away from admin-only pages
  if (userRole !== 'admin' && ADMIN_PAGES.includes(page)) page = 'upload';
  if (!document.getElementById(`page-${page}`)) page = 'dashboard';
  stopLivePolling();   // stop the Live Visitors auto-refresh when leaving that page
  // Remember the page in the URL so a reload comes back here
  if (location.hash !== '#' + page) history.replaceState(null, '', '#' + page);
  document.querySelectorAll('.page').forEach(p => p.classList.remove('active'));
  document.querySelectorAll('.nav-item').forEach(b => b.classList.remove('active'));
  document.getElementById(`page-${page}`).classList.add('active');
  const navBtn = document.querySelector(`[data-page="${page}"]`);
  if (navBtn) navBtn.classList.add('active');
  if (page === 'upload')    refreshUploadControls();
  if (page === 'dashboard') loadDashboard();
  if (page === 'files')     loadFileList();
  if (page === 'extlinks')  loadExtLinksPage();
  if (page === 'extension') loadExtensionPage();
  if (page === 'ads')       loadAdsPage();
  if (page === 'storage')   loadStoragePage();
  if (page === 'downloads')  loadDownloadsPage();
  if (page === 'referrers')  loadReferrersPage();
  if (page === 'popup')      loadPopupPage();
  if (page === 'rotation')   loadRotationPage();
  if (page === 'live')       loadLivePage();
  if (page === 'team')       loadTeamPage();
  if (page === 'requests')   loadRequestsPage();
  if (page === 'support')    loadSupportPage();
  if (page === 'duplicates')   loadDuplicatesPage();
  if (page === 'filemanager')  loadFileManagerPage();
  if (page === 'cleanup')      loadCleanupPage();
  if (page === 'filereports')  loadFileReportsPage();
  if (page === 'backlinks')    loadBacklinksPage();
}

// ── Auth ──────────────────────────────────────────────────────────────────────

async function checkAuth() {
  try {
    const data = await apiFetch('POST', '/api/auth/verify');
    userRole = data.role || 'admin';
    return true;
  } catch { return false; }
}

async function initAuth() {
  const overlay = document.getElementById('auth-overlay');

  if (apiKey) {
    if (await checkAuth()) { overlay.style.display = 'none'; return; }
    localStorage.removeItem(LS_KEY);
    apiKey = '';
  }

  overlay.style.display = 'flex';

  const form  = document.getElementById('auth-form');
  const input = document.getElementById('auth-input');
  const errEl = document.getElementById('auth-error');
  const btn   = document.getElementById('auth-btn');

  form.addEventListener('submit', async e => {
    e.preventDefault();
    const key = input.value.trim();
    if (!key) return;
    btn.disabled = true; btn.textContent = 'Verifying…'; errEl.textContent = '';

    apiKey = key;
    if (await checkAuth()) {
      localStorage.setItem(LS_KEY, key);
      overlay.style.display = 'none';
      initApp();
    } else {
      apiKey = '';
      errEl.textContent = 'Invalid API key.';
      input.select();
    }
    btn.disabled = false; btn.textContent = 'Unlock';
  });
}

function initApp() {
  const badgeText = document.getElementById('key-badge-text');
  if (badgeText) badgeText.textContent = apiKey.slice(0, 4) + '••••';

  document.querySelectorAll('.nav-item[data-page]').forEach(btn => {
    btn.addEventListener('click', () => { showPage(btn.dataset.page); closeMobileNav(); });
  });
  initMobileNav();
  initImportForm();
  initExtLinkForm();
  resumePendingImports();
  initAdForm();
  initRedirectUrlForm();
  initStorageForm();
  initKeyForm();
  initRequestsPage();
  initSupportPage();
  initMaxSizeForm();
  loadMaxSizeSetting();   // sets maxUploadBytes for the upload guard (all roles)
  const upToggle = document.getElementById('uploads-toggle-btn');
  if (upToggle) upToggle.addEventListener('click', toggleUploadsPaused);
  applyRoleUI();

  document.querySelectorAll('#dl-period-tabs .dl-period-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      dlActiveDays = parseInt(btn.dataset.days);
      loadDownloadsPage();
    });
  });

  document.querySelectorAll('#ref-period-tabs .dl-period-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      const v = btn.dataset.days;
      refActiveDays = (v === 'today' || v === 'yesterday') ? v : parseInt(v);
      loadReferrersPage();
    });
  });

  document.querySelectorAll('#pop-period-tabs .dl-period-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      const v = btn.dataset.days;
      popActiveDays = (v === 'today' || v === 'yesterday') ? v : parseInt(v);
      loadPopupPage();
    });
  });

  document.querySelectorAll('.bw-period-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      bwActiveDays = parseInt(btn.dataset.days);
      document.querySelectorAll('.bw-period-btn').forEach(b => b.classList.toggle('active', b === btn));
      loadBandwidthStats();
    });
  });

  document.getElementById('upload-shortcut').addEventListener('click', () => showPage('upload'));

  const zone  = document.getElementById('drop-zone');
  const input = document.getElementById('file-input');
  zone.addEventListener('click', () => input.click());
  zone.addEventListener('dragover', e => { e.preventDefault(); zone.classList.add('drag-over'); });
  zone.addEventListener('dragleave', () => zone.classList.remove('drag-over'));
  zone.addEventListener('drop', e => {
    e.preventDefault(); zone.classList.remove('drag-over');
    [...e.dataTransfer.files].forEach(startUpload);
  });
  input.addEventListener('change', () => { [...input.files].forEach(startUpload); input.value = ''; });

  window.addEventListener('offline', () => activeUploaders.forEach(u => u.pause()));
  window.addEventListener('online',  () => activeUploaders.forEach(u => u.resume()));

  // Support manual hash edits / links like /admin#referrers
  window.addEventListener('hashchange', () => {
    const p = location.hash.replace('#', '');
    if (p && document.getElementById(`page-${p}`)) showPage(p);
  });

  // Restore the page from the URL hash on reload; fall back to the default
  const saved = location.hash.replace('#', '');
  const fallback = userRole === 'admin' ? 'dashboard' : 'upload';
  showPage(saved && document.getElementById(`page-${saved}`) ? saved : fallback);
}

// ── Boot ──────────────────────────────────────────────────────────────────────

document.addEventListener('DOMContentLoaded', async () => {
  if (apiKey) {
    // Optimistic: show panel immediately without waiting for auth round-trip.
    // The panel renders with assumed admin role; background verify corrects it.
    userRole = 'admin';
    document.getElementById('auth-overlay').style.display = 'none';
    initApp();
    checkAuth().then(valid => {
      if (!valid) { localStorage.removeItem(LS_KEY); apiKey = ''; location.reload(); }
      else applyRoleUI(); // correct role if actually a member key
    });
  } else {
    await initAuth();
    if (apiKey) initApp();
  }
});
