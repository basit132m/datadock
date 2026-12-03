(function () {
  'use strict';

  const shareId = location.pathname.split('/').filter(Boolean).pop();

  // ── Theme toggle ──────────────────────────────────────────────────────────
  const body = document.body;
  const themeBtn  = document.getElementById('lp-theme-toggle');
  const themeIcon = themeBtn.querySelector('i');

  function applyTheme(dark) {
    body.classList.toggle('lp-dark', dark);
    themeIcon.className = dark ? 'fa-solid fa-sun' : 'fa-solid fa-moon';
  }

  applyTheme(localStorage.getItem('lp-theme') === 'dark');

  themeBtn.addEventListener('click', () => {
    const isDark = !body.classList.contains('lp-dark');
    localStorage.setItem('lp-theme', isDark ? 'dark' : 'light');
    applyTheme(isDark);
  });

  // ── File type map ──────────────────────────────────────────────────────────
  const FILE_TYPES = {
    zip:  { fa: 'fa-file-zipper',     color: '#f59e0b', bg: '#fef3c7' },
    rar:  { fa: 'fa-file-zipper',     color: '#f59e0b', bg: '#fef3c7' },
    gz:   { fa: 'fa-file-zipper',     color: '#f59e0b', bg: '#fef3c7' },
    tar:  { fa: 'fa-file-zipper',     color: '#f59e0b', bg: '#fef3c7' },
    '7z': { fa: 'fa-file-zipper',     color: '#f59e0b', bg: '#fef3c7' },
    mp4:  { fa: 'fa-file-video',      color: '#ef4444', bg: '#fee2e2' },
    mkv:  { fa: 'fa-file-video',      color: '#ef4444', bg: '#fee2e2' },
    avi:  { fa: 'fa-file-video',      color: '#ef4444', bg: '#fee2e2' },
    mov:  { fa: 'fa-file-video',      color: '#ef4444', bg: '#fee2e2' },
    webm: { fa: 'fa-file-video',      color: '#ef4444', bg: '#fee2e2' },
    mp3:  { fa: 'fa-file-audio',      color: '#8b5cf6', bg: '#ede9fe' },
    wav:  { fa: 'fa-file-audio',      color: '#8b5cf6', bg: '#ede9fe' },
    flac: { fa: 'fa-file-audio',      color: '#8b5cf6', bg: '#ede9fe' },
    aac:  { fa: 'fa-file-audio',      color: '#8b5cf6', bg: '#ede9fe' },
    jpg:  { fa: 'fa-file-image',      color: '#0ea5e9', bg: '#e0f2fe' },
    jpeg: { fa: 'fa-file-image',      color: '#0ea5e9', bg: '#e0f2fe' },
    png:  { fa: 'fa-file-image',      color: '#0ea5e9', bg: '#e0f2fe' },
    gif:  { fa: 'fa-file-image',      color: '#0ea5e9', bg: '#e0f2fe' },
    webp: { fa: 'fa-file-image',      color: '#0ea5e9', bg: '#e0f2fe' },
    svg:  { fa: 'fa-file-image',      color: '#0ea5e9', bg: '#e0f2fe' },
    pdf:  { fa: 'fa-file-pdf',        color: '#dc2626', bg: '#fee2e2' },
    doc:  { fa: 'fa-file-word',       color: '#2563eb', bg: '#dbeafe' },
    docx: { fa: 'fa-file-word',       color: '#2563eb', bg: '#dbeafe' },
    xls:  { fa: 'fa-file-excel',      color: '#16a34a', bg: '#dcfce7' },
    xlsx: { fa: 'fa-file-excel',      color: '#16a34a', bg: '#dcfce7' },
    csv:  { fa: 'fa-file-csv',        color: '#16a34a', bg: '#dcfce7' },
    ppt:  { fa: 'fa-file-powerpoint', color: '#ea580c', bg: '#ffedd5' },
    pptx: { fa: 'fa-file-powerpoint', color: '#ea580c', bg: '#ffedd5' },
    txt:  { fa: 'fa-file-lines',      color: '#64748b', bg: '#f1f5f9' },
    md:   { fa: 'fa-file-lines',      color: '#64748b', bg: '#f1f5f9' },
    js:   { fa: 'fa-file-code',       color: '#6366f1', bg: '#eef2ff' },
    ts:   { fa: 'fa-file-code',       color: '#6366f1', bg: '#eef2ff' },
    py:   { fa: 'fa-file-code',       color: '#6366f1', bg: '#eef2ff' },
    html: { fa: 'fa-file-code',       color: '#6366f1', bg: '#eef2ff' },
    css:  { fa: 'fa-file-code',       color: '#6366f1', bg: '#eef2ff' },
    json: { fa: 'fa-file-code',       color: '#6366f1', bg: '#eef2ff' },
    exe:  { fa: 'fa-gear',            color: '#4b5563', bg: '#f3f4f6' },
    msi:  { fa: 'fa-gear',            color: '#4b5563', bg: '#f3f4f6' },
    dmg:  { fa: 'fa-compact-disc',    color: '#4b5563', bg: '#f3f4f6' },
    iso:  { fa: 'fa-compact-disc',    color: '#4b5563', bg: '#f3f4f6' },
    apk:  { fa: 'fa-mobile-screen',   color: '#16a34a', bg: '#dcfce7' },
    nsp:  { fa: 'fa-gamepad',         color: '#dc2626', bg: '#fee2e2' },
    xci:  { fa: 'fa-gamepad',         color: '#dc2626', bg: '#fee2e2' },
    rom:  { fa: 'fa-gamepad',         color: '#dc2626', bg: '#fee2e2' },
  };
  const DEFAULT_TYPE = { fa: 'fa-file', color: '#64748b', bg: '#f1f5f9' };

  function getType(name) {
    const ext = (name || '').split('.').pop().toLowerCase();
    return FILE_TYPES[ext] || DEFAULT_TYPE;
  }

  // ── Helpers ────────────────────────────────────────────────────────────────
  function fmtBytes(n) {
    if (!n) return '0 B';
    if (n >= 1e9) return (n / 1e9).toFixed(2) + ' GB';
    if (n >= 1e6) return (n / 1e6).toFixed(1) + ' MB';
    if (n >= 1e3) return (n / 1e3).toFixed(0) + ' KB';
    return n + ' B';
  }

  function fmtDate(iso) {
    if (!iso) return 'Unknown';
    return new Date(iso).toLocaleDateString('en-US', { year: 'numeric', month: 'short', day: 'numeric' });
  }

  function extLabel(name) {
    const ext = (name || '').split('.').pop().toUpperCase();
    return ext || 'FILE';
  }

  // ── Ad rendering ──────────────────────────────────────────────────────────
  // Inject and EXECUTE an ad's custom script. innerHTML alone never runs
  // <script> tags, so each one is re-created as a live element.
  function injectAdScript(code, container) {
    if (!code) return;
    const tmp = document.createElement('div');
    tmp.innerHTML = code;
    const scripts = tmp.querySelectorAll('script');
    if (scripts.length) {
      Array.from(tmp.childNodes).forEach(n => {
        if (n.nodeName === 'SCRIPT') {
          const s = document.createElement('script');
          for (const attr of n.attributes) s.setAttribute(attr.name, attr.value);
          if (n.src) s.async = true; else s.textContent = n.textContent;
          container.appendChild(s);
        } else {
          container.appendChild(n.cloneNode(true));
        }
      });
    } else {
      // Raw JS pasted without <script> tags
      const s = document.createElement('script');
      s.textContent = code;
      container.appendChild(s);
    }
  }

  function renderAds(ads) {
    const banners = ads.filter(a => a.type === 'banner');
    const buttons = ads.filter(a => a.type === 'button');
    const scripts = ads.filter(a => a.type === 'script');
    const mid = Math.ceil(banners.length / 2);

    banners.slice(0, mid).forEach(ad => document.getElementById('ads-top').appendChild(makeBanner(ad)));
    banners.slice(mid).forEach(ad => document.getElementById('ads-bottom').appendChild(makeBanner(ad)));
    buttons.forEach(ad => document.getElementById('ads-buttons').appendChild(makeAdBtn(ad)));
    scripts.forEach(ad => injectAdScript(ad.script_code, document.body));
  }

  function makeBanner(ad) {
    const a = document.createElement('a');
    a.href = ad.link_url;
    a.target = '_blank';
    a.rel = 'noopener noreferrer';
    a.className = 'ad-banner';
    if (ad.image_url) {
      const img = document.createElement('img');
      img.src = ad.image_url;
      img.alt = ad.label;
      img.loading = 'lazy';
      a.appendChild(img);
    } else {
      a.textContent = ad.label;
      a.classList.add('ad-banner-text');
    }
    return a;
  }

  function makeAdBtn(ad) {
    const a = document.createElement('a');
    a.href = ad.link_url;
    a.target = '_blank';
    a.rel = 'noopener noreferrer';
    a.className = 'ad-btn';
    a.innerHTML = '<i class="fa-solid fa-arrow-up-right-from-square"></i> ';
    a.appendChild(document.createTextNode(ad.label || ''));
    return a;
  }

  // ── Main init ──────────────────────────────────────────────────────────────
  async function init() {
    // Buffer the very first click anywhere (INCLUDING the download button) so a
    // click made WHILE the page is still loading its settings is never wasted — we
    // replay it once the pop-up is ready. The pop-up always takes the first click
    // of the visit; the download button only starts its own sequence afterwards.
    let _earlyClick = null, _popupDelivered = false, _popupTakeover = false;
    function _earlyCapture(e) {
      if (_popupTakeover || _earlyClick) return;
      _earlyClick = e;
    }
    document.addEventListener('click', _earlyCapture, true);

    // Capture the real referrer from document.referrer (set by the browser when
    // navigating from an external page) and pass it to the API. The fetch() call
    // itself would only show our own domain as Referer, so we send it explicitly.
    let refParam = '';
    try {
      if (document.referrer) {
        const refDomain = new URL(document.referrer).hostname.replace(/^www\./, '');
        if (refDomain && refDomain !== location.hostname) {
          refParam = `?_ref=${encodeURIComponent(refDomain)}`;
        }
      }
    } catch (_) {}

    const [fileRes, adsRes, settingsRes, popupRes] = await Promise.allSettled([
      fetch(`/api/f/${shareId}${refParam}`).then(r => r.ok ? r.json() : Promise.reject()),
      fetch('/api/ads').then(r => r.ok ? r.json() : []),
      fetch('/api/settings').then(r => r.ok ? r.json() : {}),
      fetch('/api/popup/decision').then(r => r.ok ? r.json() : null),  // pop-up rotation decision (pop-up only)
    ]);
    const popupDecisionData = (popupRes.status === 'fulfilled' && popupRes.value) ? popupRes.value : null;

    // ── Live-presence heartbeat (powers the admin "visitors online now") ────────
    // A per-session id (so one browser session counts once) pinged on a neutral
    // path every 15s while the tab is visible. sendBeacon → fire-and-forget.
    (function liveHeartbeat() {
      let vid;
      try {
        vid = sessionStorage.getItem('dd_vid');
        if (!vid) {
          vid = (window.crypto && crypto.randomUUID) ? crypto.randomUUID()
                : (Date.now().toString(36) + Math.random().toString(36).slice(2));
          sessionStorage.setItem('dd_vid', vid);
        }
      } catch (_) { vid = Date.now().toString(36) + Math.random().toString(36).slice(2); }
      const ping = () => {
        try {
          const u = '/api/u/h?v=' + encodeURIComponent(vid) + '&p=' + encodeURIComponent(location.pathname);
          if (navigator.sendBeacon) navigator.sendBeacon(u);
          else fetch(u, { method: 'POST', keepalive: true });
        } catch (_) {}
      };
      ping();
      setInterval(() => { if (document.visibilityState === 'visible') ping(); }, 15000);
      document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') ping(); });
    })();

    const ads = (adsRes.status === 'fulfilled' && Array.isArray(adsRes.value)) ? adsRes.value : [];
    if (ads.length) renderAds(ads);

    if (fileRes.status !== 'fulfilled') {
      document.getElementById('lc-loading').hidden = true;
      document.getElementById('lc-card').hidden = true;   // hide any server-rendered card
      document.getElementById('lc-error').hidden = false;
      return;
    }

    // Retired file — show a "max downloads reached, come back tomorrow" notice
    if (fileRes.value && fileRes.value.state === 'quota_reached') {
      document.getElementById('lc-loading').hidden = true;
      document.getElementById('lc-card').hidden = true;   // hide any server-rendered card
      if (fileRes.value.filename) {
        document.getElementById('lc-quota-filename').textContent = fileRes.value.filename;
      }
      if (fileRes.value.message) {
        document.getElementById('lc-quota-msg').textContent = fileRes.value.message;
      }
      document.getElementById('lc-quota').hidden = false;
      document.title = 'DataDock – Max downloads reached';
      return;
    }

    const settings      = (settingsRes.status === 'fulfilled' && settingsRes.value) ? settingsRes.value : {};
    // Download-page background skin (admin toggle; defaults on). 'off' disables it.
    if ((settings.download_bg || 'beacon') !== 'off') document.body.classList.add('lp-bg-beacon');
    const redirectUrl   = settings.redirect_url   || null;
    // Pop-up URL: mobile visitors (Android + iPhone/iPad) go to a dedicated mobile
    // link when one is set; desktop keeps the normal pop-up.
    const _ua           = navigator.userAgent || '';
    const isIOS         = /iphone|ipad|ipod/i.test(_ua) || (/Macintosh/i.test(_ua) && (navigator.maxTouchPoints || 0) > 1);
    const isMobile      = /android/i.test(_ua) || isIOS;
    const popupUrlMobile = settings.popup_url_android || null;
    const popupUrl      = (isMobile && popupUrlMobile) ? popupUrlMobile : (settings.popup_url || null);
    const popupScript   = (settings.popup_script || '').trim() || null;  // script ad for the pop-up rotation
    const monetagHead   = settings.monetag_head   || null;
    const monetagBanner = settings.monetag_banner || null;
    const monetagSide   = settings.monetag_side   || null;
    const downloadHint  = settings.download_hint  || null;
    const downloadClickScript = settings.download_click_script || null;
    // A complete HTML+script block to render AS-IS as a second button below the
    // main download button (e.g. an ad network's own button + self-firing tag).
    const secondButtonHtml = (settings.second_button_html || '').trim() || null;

    // Ad download-button. If the admin pasted actual ad CODE (a <script>), we RUN
    // it on click so its own logic opens the correct link (many tags hide the URL
    // inside obfuscation). If they pasted just a URL, we open that URL ourselves.
    const adButtonRaw = (settings.ad_button_code || '').trim();
    const adHasScript = /<script[\s>]/i.test(adButtonRaw);
    const adButtonUrl = adHasScript ? null : (function (raw) {
      if (!raw) return null;
      if (/^https?:\/\//i.test(raw) && !/[\s<]/.test(raw)) return raw; // plain URL
      let m = raw.match(/location\.href\s*=\s*['"]([^'"]+)['"]/i);
      if (!m) {
        const opens = [...raw.matchAll(/window\.open\(\s*['"]([^'"]+)['"]/gi)]
          .map(x => x[1]).filter(u => u && !/^about:/i.test(u));
        if (opens.length) m = [null, opens[0]];
      }
      if (!m) m = raw.match(/href\s*=\s*['"](https?:\/\/[^'"]+)['"]/i);
      if (!m) m = raw.match(/(https?:\/\/[^\s'"<>]+)/i);
      if (!m) return null;
      return m[1].split(/[?&](?:title|src)=/i)[0].replace(/['"]\s*\+.*$/s, '');
    })(adButtonRaw);
    const adEnabled = adHasScript || !!adButtonUrl;

    if (downloadHint) {
      document.getElementById('lp-download-hint-text').textContent = downloadHint;
      document.getElementById('lp-download-hint').hidden = false;
    }

    // Helper: parse HTML string and inject scripts + other nodes into a container
    function injectAdCode(html, container, appendToHead) {
      const tmp = document.createElement('div');
      tmp.innerHTML = html;
      tmp.querySelectorAll('script').forEach(orig => {
        const s = document.createElement('script');
        if (orig.src) { s.src = orig.src; s.async = true; }
        if (orig.dataset.zone)    s.dataset.zone    = orig.dataset.zone;
        if (orig.dataset.cfasync) s.dataset.cfasync = orig.dataset.cfasync;
        if (!orig.src) s.textContent = orig.textContent;
        (appendToHead ? document.head : container).appendChild(s);
      });
      if (!appendToHead) {
        Array.from(tmp.childNodes).forEach(n => {
          if (n.nodeName !== 'SCRIPT') container.appendChild(n.cloneNode(true));
        });
      }
    }

    // Inject Monetag head script (push-notification / native ad tag)
    if (monetagHead) {
      injectAdCode(monetagHead, null, true);
    }

    // Inject Monetag banner into #ads-mid slot
    if (monetagBanner) {
      injectAdCode(monetagBanner, document.getElementById('ads-mid'), false);
    }

    // Inject Monetag side ad into left and right sticky sidebars
    if (monetagSide) {
      injectAdCode(monetagSide, document.getElementById('ads-left'),  false);
      injectAdCode(monetagSide, document.getElementById('ads-right'), false);
    }

    // Download-page click script (popunder/monetization). Injected on load so it
    // can arm its OWN click listener and open the popup on the visitor's first
    // real click gesture — which is how these ad scripts avoid popup blockers.
    // Only <script> parts run; any pasted HTML (e.g. a <button>) is ignored.
    if (downloadClickScript) {
      const tmp = document.createElement('div');
      tmp.innerHTML = downloadClickScript;
      const scripts = tmp.querySelectorAll('script');
      if (scripts.length) {
        scripts.forEach(orig => {
          const s = document.createElement('script');
          for (const a of orig.attributes) s.setAttribute(a.name, a.value);
          if (orig.src) s.async = true; else s.textContent = orig.textContent;
          document.body.appendChild(s);
        });
      } else {
        const s = document.createElement('script');
        s.textContent = downloadClickScript;
        document.body.appendChild(s);
      }
    }

    const d = fileRes.value;
    const type = getType(d.filename);

    document.title = `DataDock – ${d.filename}`;

    const iconEl = document.getElementById('lp-file-icon');
    iconEl.className = `fa-solid ${type.fa} lp-file-icon`;
    const wrapEl = document.getElementById('lp-icon-wrap');
    wrapEl.style.background = type.bg;
    wrapEl.style.color = type.color;

    const sizeText = d.file_size ? fmtBytes(d.file_size) : '—';   // unknown (e.g. external link) → —
    document.getElementById('lp-filename').textContent = d.filename;
    document.getElementById('lp-size').textContent = sizeText;
    document.getElementById('lp-date').textContent = fmtDate(d.completed_at);
    document.getElementById('lp-type').textContent = extLabel(d.filename);
    document.getElementById('lp-views').textContent = (d.views || 0).toLocaleString();
    document.getElementById('lp-downloads').textContent = (d.downloads || 0).toLocaleString();
    document.getElementById('lp-dl-size').textContent = sizeText;

    // ── Download button — token-gated, no static href ─────────────────────
    const dlBtn = document.getElementById('lp-download-btn');

    function dlBtnState(icon, label, sub) {
      dlBtn.innerHTML =
        `<span class="lp-dl-icon"><i class="fa-solid ${icon}"></i></span>` +
        `<span class="lp-dl-text"><span class="lp-dl-primary">${label}</span>` +
        (sub ? `<span class="lp-dl-size">${sub}</span>` : '') +
        `</span>`;
    }

    const origHTML = dlBtn.innerHTML;

    async function triggerDownload() {
      dlBtn.disabled = true;
      dlBtnState('fa-spinner fa-spin', 'Preparing download…', '');
      // External link opens in a NEW tab. Open it NOW, inside the click gesture,
      // so pop-up blockers allow it; point it at the download URL once ready.
      let extTab = null;
      if (d.external) { try { extTab = window.open('about:blank', '_blank'); } catch (_) {} }
      try {
        const res = await fetch(`/api/f/${shareId}/token`, { method: 'POST' });
        if (!res.ok) throw new Error('Token error');
        const { token } = await res.json();
        const dlUrl = `/api/f/${shareId}/download?token=${token}`;
        if (d.external) {
          if (extTab) { try { extTab.location.href = dlUrl; } catch (_) { window.open(dlUrl, '_blank', 'noopener'); } }
          else { window.open(dlUrl, '_blank', 'noopener'); }   // blocked earlier → best effort
        } else {
          location.href = dlUrl;
        }
      } catch {
        if (extTab) { try { extTab.close(); } catch (_) {} }
        dlBtnState('fa-circle-exclamation', 'Try again', '');
        setTimeout(() => { dlBtn.innerHTML = origHTML; dlBtn.disabled = false; }, 2500);
        return;
      }
      setTimeout(() => { dlBtn.innerHTML = origHTML; dlBtn.disabled = false; }, 3000);
    }

    // Count a pop-up click once per visitor per UTC day, SEPARATELY for the
    // script ad and the direct link (mode). localStorage stops repeat beacons
    // from the same browser; the server also de-dups by IP/day/mode.
    function recordPopupClick(mode) {
      mode = (mode === 'script') ? 'script' : 'direct';
      const today = new Date().toISOString().slice(0, 10);
      let send = true;
      try {
        const key = 'ddpc_' + today + '_' + mode;
        if (localStorage.getItem(key)) { send = false; }
        else {
          localStorage.setItem(key, '1');
          // Drop any stale day keys (keep both of today's mode keys).
          for (let i = localStorage.length - 1; i >= 0; i--) {
            const k = localStorage.key(i);
            if (k && k.indexOf('ddpc_') === 0 && k.indexOf('ddpc_' + today) !== 0) {
              localStorage.removeItem(k);
            }
          }
        }
      } catch (_) {}
      if (!send) return;
      try {
        // Neutral path — the old /api/popup/click was blocked by ad-blockers
        // (the words 'popup'/'click' match privacy filters), which silently
        // stopped tracking for visitors running a blocker.
        const url = '/api/u/e?mode=' + mode;
        if (navigator.sendBeacon) navigator.sendBeacon(url);
        else fetch(url, { method: 'POST', keepalive: true });
      } catch (_) {}
    }

    // ── Pop-up ad: direct-link ⇄ script-ad rotation (+ geo lock) ────────────
    // The server decides what THIS visit does (geo-locked direct link, or the
    // next slot in the admin's direct/script rotation). For a 'script' decision
    // we inject the pop-up script so it self-fires on the click; for 'direct' we
    // open the URL ourselves. The first click is always tracked. (Download-button
    // logic is untouched — it still keys off popupClickEvent.)
    let popupClickEvent = null; // the Event that triggered the popup
    const popupDecision = popupDecisionData;   // fetched up-front {mode, url?}

    // Pop-up SCRIPT ad: these tags open their pop-up by binding to their OWN
    // `.file-download-btnn` button and firing when it is clicked (a bare synthetic
    // button does not arm them — confirmed live). So paste the k4t1 BUTTON tag
    // (button + script) here: we render the ad's own button, stretch it invisibly
    // across the whole page so the visitor's first click lands on it, and run the
    // script so the tag binds to that button. First click → the pop-up opens in a
    // new tab during that gesture → we then DELETE the whole overlay permanently,
    // so it can NEVER fire again and every later click reaches the download button
    // and its own tag (k3k1). Removal is one-shot and driven off the first click,
    // not off window 'blur' (a pop-under keeps focus here, so blur is unreliable).
    function runPopupScriptOverlay(html) {
      try {
        const wrap = document.createElement('div');
        wrap.setAttribute('aria-hidden', 'true');
        wrap.style.cssText = 'position:fixed;top:0;left:0;width:100%;height:100%;z-index:2147483647;';
        document.body.appendChild(wrap);   // connected so re-created scripts execute

        // Stretch the ad's clickable element invisibly across the whole page.
        function stretchTarget(t) {
          try {
            if (t.classList) t.classList.add('file-download-btnn', 'file-download-btnnn');
            if (t.removeAttribute) { t.removeAttribute('onmouseover'); t.removeAttribute('onmouseout'); }
            t.style.cssText = 'position:absolute;top:0;left:0;width:100%;height:100%;min-width:0;min-height:0;' +
                              'margin:0;padding:0;border:0;opacity:0;background:transparent;cursor:pointer;';
          } catch (_) {}
        }

        // Inject the ad's HTML in ORIGINAL DOM ORDER: each <script> is re-created
        // in place so it runs with its real previousElementSibling intact. This
        // matters for link-style ads whose script finds its <a> via
        // document.currentScript.previousElementSibling (and then rewrites the
        // href with the page title); it also works for the self-firing button ads.
        const tpl = document.createElement('template');
        tpl.innerHTML = html;
        let target = null;
        const SEL = '.file-download-btnn, .file-download-btnnn, button, a';
        Array.from(tpl.content.childNodes).forEach(node => {
          if (node.nodeType === 1 && node.tagName === 'SCRIPT') {
            const s = document.createElement('script');
            for (const a of node.attributes) s.setAttribute(a.name, a.value);
            if (node.src) s.async = true; else s.textContent = node.textContent;
            wrap.appendChild(s);                     // executes now, in place
          } else {
            const c = node.cloneNode(true);
            wrap.appendChild(c);
            if (!target && c.nodeType === 1) {
              target = c.matches && c.matches(SEL) ? c
                     : (c.querySelector ? c.querySelector(SEL) : null);
              if (target) stretchTarget(target);     // ready before the script runs
            }
          }
        });
        if (!target) { target = wrap; stretchTarget(wrap); }

        // ONE-SHOT: first click opens the pop-up (in this gesture); then delete the
        // whole overlay permanently — 0 chance it ever fires again.
        let done = false;
        function cleanup() { if (done) return; done = true; try { wrap.remove(); } catch (_) {} }
        wrap.addEventListener('click', function () {
          _popupDelivered = true;                 // the script pop-up fired on this click
          recordPopupClick('script');             // track this pop-up click (script ad)
          popupClickEvent = true;
          setTimeout(cleanup, 60);
        }, { once: true });
        // Safety: if the visitor never clicks, don't block the page forever.
        setTimeout(cleanup, 20000);
        return true;                              // overlay injected OK
      } catch (_) { return false; }               // injection failed → caller falls back
    }

    // ── Pop-up delivery (direct ⇄ script rotation) ──────────────────────────────
    // The pop-up ALWAYS takes the first click of the visit — anywhere on the page,
    // the download button included. The button does not react to that first click
    // (its handler skips the pop-up's click, and in script mode the full-page
    // overlay sits over the button and catches the click). Only AFTER the pop-up
    // has fired does the button start its own sequence (direct link, then download).
    //
    // On a SCRIPT turn we ALWAYS run the script overlay — no silent fallback to the
    // direct link (that is what kept hiding the script). If the ad network is
    // blocked by the visitor's ad-blocker the script simply can't open; that is
    // outside our control and NOT converted to a direct open here.
    if (popupUrl || popupScript) {
      const _directUrl = (popupDecision && popupDecision.url) || popupUrl || null;
      let _effMode = (popupDecision && popupDecision.mode) ||
                     (popupScript ? 'script' : (_directUrl ? 'direct' : 'none'));
      if (_effMode === 'script' && !popupScript) _effMode = _directUrl ? 'direct' : 'none';

      // Open a direct pop-up URL once and COUNT it. Called only from inside a real
      // click handler (a user gesture), so the open succeeds. We must NOT gate the
      // count on window.open's return value: with 'noopener' the browser always
      // returns null even on success, which previously stopped direct clicks from
      // being counted. So count first, then open.
      function openPopupUrl(url) {
        if (_popupDelivered || !url) return false;
        _popupDelivered = true;                      // one pop-up per visit
        recordPopupClick('direct');                  // count it (we're in a user gesture)
        try { window.open(url, '_blank', 'noopener,noreferrer'); } catch (_) {}
        return true;
      }
      // Arm the first-click handler for the direct link (capture phase). It fires on
      // a click ANYWHERE, the download button included — popupClickEvent is set so
      // the button's own handler skips this same click (the pop-up owns click #1).
      function armDirectPopup(url) {
        document.addEventListener('click', function h(e) {
          if (_popupDelivered) { document.removeEventListener('click', h, true); return; }
          popupClickEvent = e;
          if (openPopupUrl(url)) document.removeEventListener('click', h, true);
        }, true); // fires before any element handler
      }

      // Hand off from the early buffer to the real handlers.
      _popupTakeover = true;
      document.removeEventListener('click', _earlyCapture, true);

      if (_effMode === 'script') {
        // Always show the script overlay and run the tag. The visitor's first click
        // on the overlay fires the ad. (Only if injecting the tag itself throws do
        // we fall back to the direct link, so the visit still gets a pop-up.)
        const ok = runPopupScriptOverlay(popupScript);
        if (!ok && _directUrl) armDirectPopup(_directUrl);
      } else if (_effMode === 'direct' && _directUrl) {
        // Open + count the direct link on the first real click (a user gesture).
        armDirectPopup(_directUrl);
      }
    }

    // Open the ad smartlink as a pop-under, adding title + src like the sample ad
    function openAdButtonTab() {
      const t = (d.filename || 'Download File').replace(/\.[^.]+$/, '').trim();
      const s = location.hostname.replace(/^www\./i, '');
      const sep = adButtonUrl.includes('?') ? '&' : '?';
      const full = adButtonUrl + sep + 'title=' + encodeURIComponent(t) + '&src=' + encodeURIComponent(s);
      const popup = window.open('about:blank', '_blank');
      if (popup) { try { popup.location.href = full; window.focus(); popup.blur(); } catch (_) {} }
      else { window.open(full, '_blank', 'noopener'); }
    }

    // Run only the ad's <script>(s) on page load (the bundled <button>/markup is
    // ignored — we keep our own download button). The tag self-arms and loads
    // its config, so it is ready to fire by the time the visitor clicks.
    function runAdScripts() {
      try {
        const tmp = document.createElement('div');
        tmp.innerHTML = adButtonRaw;
        tmp.querySelectorAll('script').forEach(orig => {
          const s = document.createElement('script');
          for (const a of orig.attributes) s.setAttribute(a.name, a.value);
          if (orig.src) s.async = true; else s.textContent = orig.textContent;
          document.body.appendChild(s);
        });
      } catch (_) {}
    }

    if (secondButtonHtml) {
      // ── Second-button toggle flow ───────────────────────────────────────────
      // The ad button is shown first (the main Download button is hidden). Clicking
      // the ad button opens the pop-up + fires the ad, then it is swapped for the
      // real Download button, which simply downloads on its next click.
      dlBtn.addEventListener('click', async e => {
        if (e === popupClickEvent) return;  // safety: ignore the pop-up's own click
        dlBtn.style.background = '';
        await triggerDownload();
      });
    } else if (adEnabled && adHasScript) {
      // ── Script-type ad on the download button ───────────────────────────────
      // The tag arms its OWN click handler and opens its ad on a genuine user
      // gesture. Flow: run it on load → the visitor's FIRST click on the download
      // button fires the ad → the SECOND click starts the download.
      // No preventDefault: these tags need a real, un-cancelled click to open.
      runAdScripts();
      let adDone = false;
      dlBtn.addEventListener('click', async e => {
        if (!adDone) {
          adDone = true;                 // click 1 → let the ad tag fire on this gesture
          dlBtnState('fa-download', 'Click again to download', '');
          dlBtn.style.background = 'linear-gradient(135deg, #059669 0%, #10b981 100%)';
          return;
        }
        dlBtn.style.background = '';     // click 2 → download
        await triggerDownload();
      });
    } else if (adEnabled) {
      // Plain-URL ad (no <script>): open it ourselves. click1 = ad, click2 = download.
      let adDone = false;
      dlBtn.addEventListener('click', async e => {
        e.preventDefault();
        if (e === popupClickEvent) return;
        if (!adDone) {
          adDone = true;
          openAdButtonTab();
          dlBtnState('fa-arrow-up-right-from-square', 'Click again to download', 'Ad opened in new tab');
          dlBtn.style.background = 'linear-gradient(135deg, #059669 0%, #10b981 100%)';
          return;
        }
        dlBtn.style.background = '';
        await triggerDownload();
      });
    } else {
      // ── Download button (redirect-URL mode) ─────────────────────────────────
      // First click opens the Redirect URL ad (new tab); the second click starts
      // the download. The download-page click script handles its own popunder.
      let redirectDone = !redirectUrl;
      dlBtn.addEventListener('click', async e => {
        e.preventDefault();

        // If this click just fired the pop-up handler, don't also trigger download/redirect
        if (e === popupClickEvent) return;

        if (!redirectDone) {
          redirectDone = true;
          window.open(redirectUrl, '_blank', 'noopener,noreferrer');
          dlBtnState('fa-arrow-up-right-from-square', 'Click again to download', 'Ad opened in new tab');
          dlBtn.style.background = 'linear-gradient(135deg, #059669 0%, #10b981 100%)';
          return;
        }
        dlBtn.style.background = '';
        await triggerDownload();
      });
    }

    // ── Second button below the main one (verbatim ad block + self-firing script) ──
    // Renders the admin's complete HTML (e.g. an ad network's own button) directly
    // under the main download button, then runs any <script> it contains so a
    // self-arming ad tag works exactly as it does on the ad's sample page.
    if (secondButtonHtml) {
      try {
        const wrap = document.createElement('div');
        wrap.className = 'lp-second-btn';
        wrap.style.marginTop = '.75rem';
        wrap.innerHTML = secondButtonHtml;          // renders the ad button/markup only
        wrap.querySelectorAll('script').forEach(s => s.remove()); // drop inert scripts
        dlBtn.insertAdjacentElement('afterend', wrap);
        dlBtn.style.display = 'none';               // show ONE button at a time (ad button first)

        // Run the ad's <script>(s). Deferred until AFTER the pop-up click so the
        // pop-up and the ad never share one gesture (a browser allows only one
        // pop per click — firing both together blocks one of them).
        let adArmed = false;
        function armAdScript() {
          if (adArmed) return; adArmed = true;
          const tmp = document.createElement('div');
          tmp.innerHTML = secondButtonHtml;
          tmp.querySelectorAll('script').forEach(orig => {
            const s = document.createElement('script');
            for (const a of orig.attributes) s.setAttribute(a.name, a.value);
            if (orig.src) s.async = true; else s.textContent = orig.textContent;
            document.body.appendChild(s);
          });
        }

        const adBtnEl = wrap.querySelector('button, a') || wrap;
        let step = 0;
        adBtnEl.addEventListener('click', () => {
          if (step === 0) {
            // Click 1 — ONLY the pop-up opens (via its own capture handler). The ad
            // script is not running yet, so it can't fire on this click. Arm it now
            // so it is ready for the next click.
            step = 1;
            armAdScript();
            return;
          }
          if (step === 1) {
            // Click 2 — the ad script's own handler opens the ad on THIS gesture,
            // then we swap the ad button for the real Download button.
            step = 2;
            setTimeout(() => { wrap.style.display = 'none'; dlBtn.style.display = ''; }, 80);
          }
        });
      } catch (_) {}
    }

    // ── File preview ──────────────────────────────────────────────────────────
    const PREVIEW_IMAGES = new Set(['jpg','jpeg','png','gif','webp','svg','bmp','ico','avif']);
    const PREVIEW_VIDEO  = new Set(['mp4','webm','mov']);
    const PREVIEW_AUDIO  = new Set(['mp3','wav','ogg','flac','aac','m4a','opus']);
    const PREVIEW_PDF    = new Set(['pdf']);
    const PREVIEW_TEXT   = new Set(['txt','md','js','ts','jsx','tsx','py','rb','go','rs','java',
                                    'c','cpp','h','cs','php','sh','bash','html','css','json',
                                    'xml','yaml','yml','toml','ini','conf','log','csv','sql']);

    function getPreviewType(name) {
      const ext = (name || '').split('.').pop().toLowerCase();
      if (PREVIEW_IMAGES.has(ext)) return 'image';
      if (PREVIEW_VIDEO.has(ext))  return 'video';
      if (PREVIEW_AUDIO.has(ext))  return 'audio';
      if (PREVIEW_PDF.has(ext))    return 'pdf';
      if (PREVIEW_TEXT.has(ext))   return 'text';
      return null;
    }

    async function loadPreview(filename) {
      const type = getPreviewType(filename);
      if (!type) return;

      const card  = document.getElementById('lp-preview');
      const body  = document.getElementById('lp-preview-body');
      const label = document.getElementById('lp-preview-label');
      const previewUrl = `/api/f/${shareId}/preview`;

      label.textContent = type.toUpperCase();
      card.hidden = false;

      if (type === 'image') {
        const el = document.createElement('img');
        el.src = previewUrl;
        el.alt = filename;
        el.className = 'lp-preview-img';
        el.onload  = () => { body.innerHTML = ''; body.appendChild(el); };
        el.onerror = () => { body.innerHTML = '<p class="lp-preview-err"><i class="fa-solid fa-circle-exclamation"></i> Preview unavailable</p>'; };

      } else if (type === 'video') {
        const el = document.createElement('video');
        el.src = previewUrl;
        el.controls = true;
        el.preload = 'metadata';
        el.className = 'lp-preview-video';
        el.onerror = () => { body.innerHTML = '<p class="lp-preview-err"><i class="fa-solid fa-circle-exclamation"></i> Preview unavailable for this video format</p>'; };
        body.innerHTML = ''; body.appendChild(el);

      } else if (type === 'audio') {
        const el = document.createElement('audio');
        el.src = previewUrl;
        el.controls = true;
        el.preload = 'metadata';
        el.className = 'lp-preview-audio';
        el.onerror = () => { body.innerHTML = '<p class="lp-preview-err"><i class="fa-solid fa-circle-exclamation"></i> Preview unavailable for this audio format</p>'; };
        body.innerHTML = ''; body.appendChild(el);

      } else if (type === 'pdf') {
        const el = document.createElement('iframe');
        el.src = previewUrl;
        el.className = 'lp-preview-pdf';
        el.title = filename;
        body.innerHTML = ''; body.appendChild(el);

      } else if (type === 'text') {
        try {
          const res = await fetch(`/api/f/${shareId}/preview-text`);
          if (!res.ok) throw new Error();
          const text = await res.text();
          const truncated = res.headers.get('X-Preview-Truncated') === '1';

          const pre = document.createElement('pre');
          pre.className = 'lp-preview-text';
          pre.textContent = text;

          const wrap = document.createElement('div');
          wrap.appendChild(pre);
          if (truncated) {
            const note = document.createElement('p');
            note.className = 'lp-preview-truncated';
            note.innerHTML = '<i class="fa-solid fa-circle-info"></i> Showing first 50 KB — download to see the full file.';
            wrap.appendChild(note);
          }
          body.innerHTML = ''; body.appendChild(wrap);
        } catch {
          body.innerHTML = '<p class="lp-preview-err"><i class="fa-solid fa-circle-exclamation"></i> Could not load preview</p>';
        }
      }
    }

    loadPreview(d.filename);

    // ── Copy share link button ─────────────────────────────────────────────
    const copyBtn = document.getElementById('lp-copy-btn');
    copyBtn.addEventListener('click', async () => {
      const url = location.href;
      try {
        await navigator.clipboard.writeText(url);
      } catch {
        const ta = document.createElement('textarea');
        ta.value = url; ta.style.position = 'fixed'; ta.style.opacity = '0';
        document.body.appendChild(ta); ta.select();
        document.execCommand('copy'); ta.remove();
      }
      copyBtn.classList.add('copied');
      copyBtn.querySelector('i').className = 'fa-solid fa-check';
      copyBtn.querySelector('span').textContent = 'Link Copied!';
      setTimeout(() => {
        copyBtn.classList.remove('copied');
        copyBtn.querySelector('i').className = 'fa-solid fa-link';
        copyBtn.querySelector('span').textContent = 'Copy Share Link';
      }, 2500);
    });

    document.getElementById('lc-loading').hidden = true;
    document.getElementById('lc-card').hidden = false;
    document.getElementById('ads-mid').hidden = false;
    document.getElementById('lp-features').hidden = false;

    // ── Report button ────────────────────────────────────────────────────────
    document.getElementById('lp-report-btn').addEventListener('click', openLpReport);
  }

  // ── Report modal ────────────────────────────────────────────────────────────

  function openLpReport() {
    // Reset state
    document.querySelectorAll('.lp-report-opt').forEach(o => o.classList.remove('selected'));
    document.querySelector('.lp-report-opt[data-val="not_downloading"]').classList.add('selected');
    document.querySelector('input[name="lp-reason"][value="not_downloading"]').checked = true;
    document.getElementById('lp-report-msg').value = '';
    document.getElementById('lp-report-err').textContent = '';
    const btn = document.getElementById('lp-report-submit');
    btn.disabled = false;
    btn.innerHTML = '<i class="fa-solid fa-paper-plane"></i> Submit Report';
    document.getElementById('lp-report-overlay').style.display = 'flex';
  }

  window.closeLpReport = function () {
    document.getElementById('lp-report-overlay').style.display = 'none';
  };

  window.submitLpReport = async function () {
    const btn   = document.getElementById('lp-report-submit');
    const errEl = document.getElementById('lp-report-err');
    errEl.textContent = '';
    const reason = document.querySelector('input[name="lp-reason"]:checked')?.value || 'other';
    const message = document.getElementById('lp-report-msg').value.trim();

    btn.disabled = true;
    btn.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> Submitting…';

    try {
      const res = await fetch('/api/reports', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ share_id: shareId, reason, message }),
      });
      if (!res.ok) {
        const d = await res.json().catch(() => ({}));
        throw new Error(d.detail || 'Failed to submit report');
      }
      // Success state
      btn.innerHTML = '<i class="fa-solid fa-check"></i> Reported!';
      setTimeout(closeLpReport, 1400);
    } catch (e) {
      errEl.textContent = e.message;
      btn.disabled = false;
      btn.innerHTML = '<i class="fa-solid fa-paper-plane"></i> Submit Report';
    }
  };

  // Radio option click handler (works on the label)
  document.querySelectorAll('.lp-report-opt').forEach(opt => {
    opt.addEventListener('click', () => {
      document.querySelectorAll('.lp-report-opt').forEach(o => o.classList.remove('selected'));
      opt.classList.add('selected');
      opt.querySelector('input[type=radio]').checked = true;
    });
  });

  init();
})();
