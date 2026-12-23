/* catalog page: faceted search, sorting, table/cards/list, URL state */
(function () {
  'use strict';
  const FACETS = [
    ['vendor', 'Manufacturer'], ['category', 'Category'], ['mcu_family', 'MCU family'], ['size', 'Size'], ['resolution', 'Resolution'],
    ['panel', 'Panel'], ['touch', 'Touch'], ['interface', 'Display interface'], ['shape', 'Shape'], ['driver_ic', 'Display driver'],
    ['flash', 'Flash'], ['psram', 'PSRAM'], ['sram', 'SRAM'], ['frequency', 'CPU frequency'], ['coprocessor', 'Co-processor'],
    ['wifi', 'Wi-Fi'], ['bt', 'Bluetooth'], ['speaker', 'Speaker'], ['shell', 'Case / shell'], ['feat', 'Features'], ['tags', 'Tags'],
  ];
  const OPEN_DEFAULT = new Set(['vendor', 'category', 'mcu_family', 'size', 'resolution', 'touch', 'interface', 'feat', 'tags']);
  // PSRAM, flash, touch, display interface, Wi-Fi/BT, speaker, case and files are shown as pictograms in the
  // single Features column, which is always the last column
  const COLS = [
    ['thumb', '', true], ['model', 'Model', true], ['vendor', 'Manufacturer', true], ['size', 'Size', true], ['resolution', 'Resolution', true],
    ['panel', 'Panel', true], ['mcu_family', 'MCU', true], ['mcu', 'MCU part', false], ['sram', 'SRAM', false], ['frequency', 'CPU', false],
    ['driver_ic', 'Driver', false], ['category', 'Category', false], ['dimensions', 'Dimensions', false], ['tags', 'Tags', false],
    ['features', 'Features', true],
  ];
  const SORTS = [['relevance', 'relevance'], ['model', 'model'], ['vendor', 'vendor'], ['size', 'size'], ['resolution', 'resolution (pixels)'],
    ['panel', 'panel'], ['touch', 'touch'], ['interface', 'interface'], ['mcu_family', 'MCU'], ['flash', 'flash'], ['psram', 'PSRAM'], ['sram', 'SRAM'],
    ['frequency', 'CPU frequency'], ['driver_ic', 'driver IC'], ['category', 'category'], ['features', 'number of features']];
  let MODELS = [], BYID = {}, INDEX = null, META = null;
  const FEATBYNAME = {};
  const st = { q: '', f: {}, sort: 'size', dir: 'asc', view: 'table', cols: null, closed: new Set(), open: new Set() };
  let viewPicked = false, shown = 0, lastListKey = '', lastCompute = null, drawerOpen = false;

  const isPhone = () => window.matchMedia('(max-width: 767px)').matches;
  const isNarrow = () => window.matchMedia('(max-width: 899px)').matches;
  const finePointer = () => window.matchMedia('(hover: hover) and (pointer: fine)').matches;
  const defaultView = () => (isPhone() ? 'list' : 'table');
  const pageSize = () => (isPhone() ? 40 : 150);
  const filterCount = () => Object.values(st.f).reduce((n, s) => n + s.size, 0);

  const val = (m, k) => {
    if (k === 'tags') return m.tags;
    if (k === 'feat') return (m.features || []).map((f) => f.name);
    if (k === 'files') return m.files.length;
    if (k === 'features') return (m.features || []).length;
    const v = m.params[k];
    return v == null ? '' : v;
  };
  const sortVal = (m, k) => {
    const p = m.params;
    switch (k) {
      case 'size': return p.size_in == null ? Infinity : p.size_in;
      case 'resolution': return p.pixels == null ? Infinity : p.pixels;
      case 'flash': case 'psram': case 'sram': { const b = toBytes(p[k]); return b == null ? Infinity : b; }
      case 'frequency': { const n = parseFloat((/(\d+(?:\.\d+)?)\s*MHz/i.exec(p.frequency || '') || [])[1]); return isNaN(n) ? Infinity : n; }
      case 'files': return m.files.length;
      case 'features': return (m.features || []).length;
      case 'model': return m.model.toLowerCase();
      default: return String(val(m, k) || '\uffff').toLowerCase();
    }
  };
  const numericFacet = { size: (v) => parseFloat(v) || 0, resolution: (v) => { const a = v.split('x').map(Number); return a[0] * a[1] || 0; },
    flash: (v) => toBytes(v) || 0, psram: (v) => toBytes(v) || 0, sram: (v) => toBytes(v) || 0, frequency: (v) => parseFloat(v) || 0 };

  // ---------- URL state
  function readHash() {
    const h = new URLSearchParams(location.hash.slice(1));
    st.q = h.get('q') || '';
    st.f = {};
    for (const [k, v] of h) if (k.startsWith('f.')) st.f[k.slice(2)] = new Set(v.split('|').filter(Boolean));
    st.sort = h.get('sort') || (st.q ? 'relevance' : 'size');
    st.dir = h.get('dir') || 'asc';
    const stored = localStorage.getItem('gc.view');
    viewPicked = !!(h.get('view') || stored);
    st.view = h.get('view') || stored || defaultView();
    const c = h.get('cols') || localStorage.getItem('gc.cols');
    st.cols = c ? new Set(c.split(',')) : new Set(COLS.filter((x) => x[2]).map((x) => x[0]));
  }
  function writeHash() {
    const h = new URLSearchParams();
    if (st.q) h.set('q', st.q);
    for (const [k, s] of Object.entries(st.f)) if (s.size) h.set('f.' + k, [...s].join('|'));
    if (st.sort !== (st.q ? 'relevance' : 'size')) h.set('sort', st.sort);
    if (st.dir !== 'asc') h.set('dir', st.dir);
    if (viewPicked && st.view !== defaultView()) h.set('view', st.view);
    const s = h.toString();
    history.replaceState(null, '', s ? '#' + s : location.pathname + location.search);
    if (viewPicked) localStorage.setItem('gc.view', st.view);
    localStorage.setItem('gc.cols', [...st.cols].join(','));
  }
  function setView(v) {
    st.view = v;
    viewPicked = true;
    localStorage.setItem('gc.view', v);
    render();
  }

  // ---------- query parsing: free text + key:value filters
  function parseQuery(q) {
    const kv = [], free = [];
    const re = /(\w+)[:=]("([^"]*)"|(\S+))|("([^"]*)")|(\S+)/g;
    let m;
    while ((m = re.exec(q))) {
      if (m[1]) kv.push([m[1].toLowerCase(), (m[3] != null ? m[3] : m[4]).toLowerCase()]);
      else free.push(m[6] != null ? m[6] : m[7]);
    }
    return { kv, free: free.join(' ') };
  }
  const KEY_ALIAS = { feat: 'feat', feature: 'feat', has: 'feat', tag: 'tags', mcu: 'mcu', size: 'size', res: 'resolution', touch: 'touch', panel: 'panel', iface: 'interface', vendor: 'vendor', driver: 'driver_ic', cat: 'category' };
  function kvMatch(m, k, v) {
    k = KEY_ALIAS[k] || k;
    if (k === 'tags') return m.tags.some((t) => t.toLowerCase().includes(v));
    if (k === 'feat') return (m.features || []).some((f) => f.name.toLowerCase().includes(v) || f.id.includes(v) || f.label.toLowerCase().includes(v));
    if (k === 'size') { const n = parseFloat(v); if (!isNaN(n) && m.params.size_in != null) return Math.abs(m.params.size_in - n) < 0.051; }
    if (k === 'mcu') return [m.params.mcu, m.params.mcu_family].some((x) => (x || '').toLowerCase().includes(v));
    const x = m.params[k];
    if (x == null) return k === 'model' ? m.model.toLowerCase().includes(v) : false;
    return String(x).toLowerCase().includes(v);
  }

  // ---------- filtering
  function compute() {
    const { kv, free } = parseQuery(st.q);
    let base = MODELS, scores = null, fallback = false;
    if (free.trim()) {
      const opts = { prefix: true, fuzzy: 0.15, boost: { model: 5, aliases: 4, tags: 2, title: 2, vendor: 2 }, combineWith: 'AND' };
      let res = INDEX.search(free, opts);
      if (!res.length) { res = INDEX.search(free, { ...opts, combineWith: 'OR' }); fallback = res.length > 0; }
      scores = {};
      res.forEach((r) => { scores[r.id] = r.score; });
      base = MODELS.filter((m) => scores[m.id] != null);
    }
    if (kv.length) base = base.filter((m) => kv.every(([k, v]) => kvMatch(m, k, v)));
    const passes = (m, skip) => Object.entries(st.f).every(([k, s]) => {
      if (!s.size || k === skip) return true;
      const v = val(m, k);
      return Array.isArray(v) ? v.some((x) => s.has(x)) : s.has(String(v || '∅'));
    });
    const list = base.filter((m) => passes(m));
    // facet counts (each facet ignores its own selection)
    const counts = {};
    for (const [k] of FACETS) {
      const c = {};
      for (const m of base) {
        if (!passes(m, k)) continue;
        const v = val(m, k);
        (Array.isArray(v) ? v : [String(v || '∅')]).forEach((x) => { c[x] = (c[x] || 0) + 1; });
      }
      // keep selected values visible even with 0
      (st.f[k] || new Set()).forEach((x) => { if (!(x in c)) c[x] = 0; });
      // also show all values (count 0) for discoverability
      for (const m of MODELS) { const v = val(m, k); (Array.isArray(v) ? v : [String(v || '∅')]).forEach((x) => { if (!(x in c)) c[x] = 0; }); }
      counts[k] = c;
    }
    // sorting
    const dir = st.dir === 'desc' ? -1 : 1;
    if (st.sort === 'relevance' && scores) list.sort((a, b) => (scores[b.id] - scores[a.id]) * dir);
    else {
      const k = st.sort === 'relevance' ? 'size' : st.sort;
      list.sort((a, b) => {
        const x = sortVal(a, k), y = sortVal(b, k);
        if (x === y) return a.model.localeCompare(b.model, undefined, { numeric: true });
        if (x === Infinity) return 1; if (y === Infinity) return -1;
        return (x < y ? -1 : 1) * dir;
      });
    }
    return { list, counts, fallback };
  }

  // ---------- rendering
  function chipHTML(emptyMsg) {
    const chips = [];
    for (const [k, s] of Object.entries(st.f)) s.forEach((v) => chips.push(`<span class="chip x" data-k="${k}" data-v="${esc(v)}"><b>${esc(k)}</b>=${esc(v)}</span>`));
    return chips.join('') || (emptyMsg || '');
  }
  function renderChips() {
    const el = $('#chips');
    if (el) el.innerHTML = chipHTML('<span class="na">None — pick values below or type key:value</span>');
    const ac = $('#achips');
    if (ac) ac.innerHTML = chipHTML();
  }
  function updateFilterChrome(listLen) {
    const n = filterCount();
    const b = $('#fbadge');
    if (b) { b.hidden = !n; b.textContent = n; }
    const apply = $('#fapply');
    if (apply) apply.textContent = 'Show ' + listLen + ' board' + (listLen === 1 ? '' : 's');
    const btn = $('#fbtn');
    if (btn) btn.setAttribute('aria-expanded', drawerOpen ? 'true' : 'false');
  }
  function renderFacets(counts) {
    renderChips();
    const host = $('#facets');
    if (!host) return;
    // On narrow screens, only build the (large) facet DOM once the drawer is open
    if (isNarrow() && !drawerOpen) { host.innerHTML = ''; return; }
    const html = FACETS.map(([k, label]) => {
      const c = counts[k];
      let entries = Object.entries(c);
      if (numericFacet[k]) entries.sort((a, b) => (a[0] === '∅') - (b[0] === '∅') || numericFacet[k](a[0]) - numericFacet[k](b[0]));
      else entries.sort((a, b) => (a[0] === '∅') - (b[0] === '∅') || b[1] - a[1] || a[0].localeCompare(b[0]));
      const sel = st.f[k] || new Set();
      const max = Math.max(1, ...entries.map((e) => e[1]));
      const closed = st.open.has(k) ? false : st.closed.has(k) ? true : !OPEN_DEFAULT.has(k) && !sel.size;
      const nonEmpty = entries.filter((e) => e[0] !== '∅').length;
      return `<div class="facet ${closed ? 'closed' : ''}" data-k="${k}"><h4><span>${esc(label)} <span class="na">(${nonEmpty})</span></span><span class="tw">${closed ? '+' : '−'}</span></h4>
        ${entries.length > 12 ? `<input class="small ffilter" placeholder="filter ${esc(label.toLowerCase())}…">` : ''}
        <div class="fv">${entries.map(([v, n]) => `<label class="${n ? '' : 'zero'}" data-v="${esc(v.toLowerCase())}"><input type="checkbox" value="${esc(v)}" ${sel.has(v) ? 'checked' : ''}>
          <span>${k === 'feat' && FEATBYNAME[v] ? `<svg class="fac-ic fc-${esc(FEATBYNAME[v].category)}" width="14" height="14" aria-hidden="true"><use href="${FEAT_SPRITE}#f-${esc(FEATBYNAME[v].icon)}"/></svg>` : ''}${v === '∅' ? '<span class="na">(unknown)</span>' : esc(v)}</span><span class="n">${n}</span></label><div class="bar" style="width:${Math.round((n / max) * 100)}%"></div>`).join('')}</div></div>`;
    }).join('');
    host.innerHTML = html;
  }
  const cell = (m, k, q) => {
    const p = m.params;
    switch (k) {
      case 'thumb': { const im = m.images[0]; return `<td data-col="thumb">${im ? `<a href="${modelURL(m.id)}" data-pv="${esc(m.id)}" tabindex="-1"><img class="th" loading="lazy" decoding="async" width="52" height="38" src="${esc(im.thumb || im.src)}" alt="${esc(m.model)}"></a>` : ''}</td>`; }
      case 'model': return `<td class="m" data-col="model"><a href="${modelURL(m.id)}" data-pv="${esc(m.id)}">${highlight(m.model, q)}</a>${m.notes.some((n) => n.level === 'warning') ? ' <span class="badge warn" title="variant warning">!</span>' : ''}${m.downloads_only ? ' <span class="badge info" title="only on the file server">fs</span>' : ''}</td>`;
      case 'features': return `<td class="feats" data-col="features">${ficons(m, 18, { click: true }) || '<span class="na">—</span>'}</td>`;
      case 'tags': return `<td data-col="tags">${m.tags.slice(0, 6).map((t) => `<span class="tag" data-tag="${esc(t)}">${esc(t)}</span>`).join(' ')}</td>`;
      default: { const v = val(m, k); return `<td data-col="${k}" class="${v ? '' : 'na'}" title="${esc(v)}">${v ? esc(String(v).length > 34 ? String(v).slice(0, 32) + '…' : v) : '—'}</td>`; }
    }
  };
  function renderTable(list) {
    const cols = COLS.filter((c) => c[0] !== 'features' && st.cols.has(c[0])).concat([COLS.find((c) => c[0] === 'features')]);
    const head = cols.map(([k, l]) => `<th data-col="${k}" data-sort="${k === 'thumb' ? '' : k}">${esc(l)}${st.sort === k ? ` <span class="ar">${st.dir === 'asc' ? '▲' : '▼'}</span>` : ''}</th>`).join('');
    const q = parseQuery(st.q).free;
    return `<div class="tblwrap"><table class="grid"><thead><tr>${head}</tr></thead><tbody>${list.map((m) => `<tr>${cols.map((c) => cell(m, c[0], q)).join('')}</tr>`).join('')}</tbody></table></div>`;
  }
  function renderCards(list) {
    const q = parseQuery(st.q).free;
    return `<div class="cards">${list.map((m) => {
      const p = m.params, im = m.images[0];
      const kv = [['size', p.size], ['res', p.resolution], ['mcu', p.mcu_family], ['panel', p.panel]].filter((x) => x[1]);
      return `<div class="card"><a href="${modelURL(m.id)}" class="im" data-pv="${esc(m.id)}" style="background-image:url('${im ? esc(im.thumb || im.src) : ''}')"><span class="vend">${esc(m.vendor)}</span></a>
        <div class="bd"><a class="md" href="${modelURL(m.id)}">${highlight(m.model, q)}</a>
        <div class="kv">${kv.map(([k, v]) => `<span>${k}</span><span>${esc(v)}</span>`).join('')}</div>
        ${(m.features || []).length ? `<div class="feats">${ficons(m, 18, { click: true })}</div>` : ''}
        <div class="tags">${m.tags.filter((t) => !t.startsWith('vendor:')).slice(0, 8).map((t) => `<span class="tag" data-tag="${esc(t)}">${esc(t)}</span>`).join('')}</div></div></div>`;
    }).join('')}</div>`;
  }
  function renderList(list) {
    const q = parseQuery(st.q).free;
    return `<div class="mlist">${list.map((m) => {
      const p = m.params, im = m.images[0], feats = m.features || [];
      const shownF = feats.slice(0, 11), more = feats.length - shownF.length;
      const sub = [m.vendor, p.size, p.resolution, p.mcu_family || p.mcu].filter(Boolean).join(' · ');
      return `<a class="mrow" href="${modelURL(m.id)}">${im
        ? `<img class="th" loading="lazy" decoding="async" width="56" height="42" src="${esc(im.thumb || im.src)}" alt="">`
        : `<span class="th empty" aria-hidden="true"></span>`}
        <div class="mmeta"><div class="md">${highlight(m.model, q)}</div><div class="msub">${esc(sub)}</div>
        ${feats.length ? `<div class="feats">${shownF.map((f) => ficon(f, 18, { passive: true })).join('')}${more > 0 ? `<span class="fmore">+${more}</span>` : ''}</div>` : ''}</div></a>`;
    }).join('')}</div>`;
  }
  function moreBar(shownN, total) {
    if (total <= shownN && total <= pageSize()) return '';
    if (total <= shownN) return `<div class="morebar"><span class="count">Showing all <b>${total}</b></span></div>`;
    return `<div class="morebar"><span class="count">Showing <b>${shownN}</b> of <b>${total}</b></span>
      <button type="button" id="showmore">Show more</button>
      <button type="button" id="showall">Show all</button></div>`;
  }
  function render() {
    const { list, counts, fallback } = compute();
    lastCompute = { list, counts, fallback };
    const key = JSON.stringify({ q: st.q, f: Object.fromEntries(Object.entries(st.f).map(([k, s]) => [k, [...s].sort()])), sort: st.sort, dir: st.dir });
    if (key !== lastListKey) { shown = pageSize(); lastListKey = key; }
    if (!shown) shown = pageSize();
    renderFacets(counts);
    updateFilterChrome(list.length);
    $('#count').innerHTML = `<b>${list.length}</b> / ${MODELS.length} boards${fallback ? ' <span class="na">(no exact match – showing any-term results)</span>' : ''}`;
    hidePop();
    const page = list.slice(0, shown);
    const body = list.length
      ? (st.view === 'cards' ? renderCards(page) : st.view === 'list' ? renderList(page) : renderTable(page))
      : `<div class="empty">No boards match. Try fewer terms or <a href="#" id="clearall">reset filters</a>.</div>`;
    $('#results').innerHTML = body + (list.length ? moreBar(page.length, list.length) : '');
    const vl = $('#vlist'), vt = $('#vtable'), vc = $('#vcards');
    if (vl) vl.classList.toggle('on', st.view === 'list');
    if (vt) vt.classList.toggle('on', st.view === 'table');
    if (vc) vc.classList.toggle('on', st.view === 'cards');
    $('#colsmenu').style.display = st.view === 'table' ? '' : 'none';
    if (st.view !== 'table' && colsOpen) closeCols(false);
    $('#sort').value = st.sort;
    $('#dir').textContent = st.dir === 'asc' ? '↑ Asc' : '↓ Desc';
    writeHash();
    window.__lastList = list;
  }
  function toggle(k, v) {
    const s = st.f[k] || (st.f[k] = new Set());
    s.has(v) ? s.delete(v) : s.add(v);
    if (!s.size) delete st.f[k];
    render();
  }
  function exportCSV() {
    const list = window.__lastList || [];
    const keys = ['model', 'vendor', 'category', 'size', 'resolution', 'panel', 'touch', 'interface', 'mcu', 'mcu_family', 'frequency', 'sram', 'psram', 'rom', 'flash', 'driver_ic', 'wifi', 'bt', 'speaker', 'shell', 'dimensions'];
    const q = (s) => '"' + String(s == null ? '' : s).replace(/"/g, '""') + '"';
    const rows = [keys.concat(['features', 'tags', 'url']).join(',')].concat(list.map((m) => keys.map((k) => q(k === 'model' ? m.model : k === 'vendor' ? m.vendor : m.params[k])).concat([q((m.features || []).map((f) => f.label).join('; ')), q(m.tags.join('; ')), q(new URL(modelURL(m.id), location.href).href)]).join(',')));
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([rows.join('\n')], { type: 'text/csv' }));
    a.download = 'guition-catalog.csv';
    a.click();
  }

  // ---------- Columns picker: anchored popover on desktop, bottom sheet on narrow screens
  let colsOpen = false;
  function placeCols() {
    const panel = $('#colspanel');
    if (!panel || panel.hidden) return;
    if (isNarrow()) { panel.style.left = ''; panel.style.top = ''; panel.style.maxHeight = ''; return; }
    const r = $('#colsbtn').getBoundingClientRect(), vw = window.innerWidth, vh = window.innerHeight, gap = 6;
    const pw = panel.offsetWidth;
    let left = r.right - pw;                                   // align the panel's right edge with the button
    left = Math.max(8, Math.min(left, vw - pw - 8));            // never clip off either side
    const below = vh - r.bottom - gap - 8, above = r.top - gap - 8;
    let top;
    if (below >= Math.min(panel.scrollHeight, 320) || below >= above) { top = r.bottom + gap; panel.style.maxHeight = Math.max(160, below) + 'px'; }
    else { panel.style.maxHeight = Math.max(160, above) + 'px'; top = r.top - gap - panel.offsetHeight; }
    panel.style.left = Math.round(left) + 'px';
    panel.style.top = Math.round(Math.max(8, top)) + 'px';
  }
  function openCols() {
    if (drawerOpen) closeDrawer();
    colsOpen = true;
    const panel = $('#colspanel');
    panel.hidden = false;
    const narrow = isNarrow();
    panel.setAttribute('aria-modal', narrow ? 'true' : 'false');
    if (narrow) { $('#cscrim').hidden = false; document.body.classList.add('cols-open'); }
    $('#colsbtn').setAttribute('aria-expanded', 'true');
    placeCols();
    const first = $('#colsclose'); if (first) first.focus({ preventScroll: true });
  }
  function closeCols(focusBtn = true) {
    colsOpen = false;
    const panel = $('#colspanel'); if (panel) panel.hidden = true;
    const scrim = $('#cscrim'); if (scrim) scrim.hidden = true;
    document.body.classList.remove('cols-open');
    const btn = $('#colsbtn');
    if (btn) { btn.setAttribute('aria-expanded', 'false'); if (focusBtn && btn.offsetParent) btn.focus({ preventScroll: true }); }
  }

  function openDrawer() {
    drawerOpen = true;
    const sb = $('#filters'); if (sb) sb.classList.add('open');
    const scrim = $('#fscrim'); if (scrim) scrim.classList.add('on');
    document.body.classList.add('fd-open');
    if (lastCompute) renderFacets(lastCompute.counts);
    updateFilterChrome(lastCompute ? lastCompute.list.length : 0);
    const close = $('#fclose'); if (close) close.focus();
  }
  function closeDrawer() {
    drawerOpen = false;
    const sb = $('#filters'); if (sb) sb.classList.remove('open');
    const scrim = $('#fscrim'); if (scrim) scrim.classList.remove('on');
    document.body.classList.remove('fd-open');
    const btn = $('#fbtn'); if (btn) { btn.setAttribute('aria-expanded', 'false'); btn.focus(); }
  }

  // ---------- events
  function bind() {
    const qi = $('#q');
    qi.value = st.q;
    let t;
    qi.addEventListener('input', () => { clearTimeout(t); t = setTimeout(() => { const had = !!st.q; st.q = qi.value.trim(); if (!had && st.q && st.sort === 'size') st.sort = 'relevance'; if (!st.q && st.sort === 'relevance') st.sort = 'size'; render(); }, 120); });
    document.addEventListener('keydown', (e) => {
      if (e.key === '/' && document.activeElement !== qi && !/input|select|textarea/i.test(document.activeElement.tagName)) { e.preventDefault(); qi.focus(); qi.select(); }
      if (e.key === 'Escape' && document.activeElement === qi) { qi.value = ''; st.q = ''; render(); }
      if (e.key === 'Escape' && colsOpen) { e.preventDefault(); closeCols(); return; }
      if (e.key === 'Escape' && drawerOpen) { e.preventDefault(); closeDrawer(); }
    });
    $('#facets').addEventListener('change', (e) => { if (e.target.type === 'checkbox') toggle(e.target.closest('.facet').dataset.k, e.target.value); });
    $('#facets').addEventListener('click', (e) => {
      const h = e.target.closest('h4');
      if (h) { const f = h.parentElement, k = f.dataset.k; const nowClosed = !f.classList.contains('closed'); f.classList.toggle('closed'); h.querySelector('.tw').textContent = nowClosed ? '+' : '−'; if (nowClosed) { st.closed.add(k); st.open.delete(k); } else { st.open.add(k); st.closed.delete(k); } }
    });
    $('#facets').addEventListener('input', (e) => {
      if (!e.target.classList.contains('ffilter')) return;
      const v = e.target.value.toLowerCase();
      $$('label', e.target.parentElement).forEach((l) => { const show = l.dataset.v.includes(v); l.style.display = show ? '' : 'none'; l.nextElementSibling.style.display = show ? '' : 'none'; });
    });
    const chipClick = (e) => { const c = e.target.closest('.chip'); if (c) toggle(c.dataset.k, c.dataset.v); };
    $('#chips').addEventListener('click', chipClick);
    const ac = $('#achips'); if (ac) ac.addEventListener('click', chipClick);
    $('#results').addEventListener('click', (e) => {
      if (e.target.id === 'showmore') { shown += pageSize(); render(); return; }
      if (e.target.id === 'showall') { shown = (window.__lastList || []).length; render(); return; }
      const th = e.target.closest('th[data-sort]');
      if (th && th.dataset.sort) { const k = th.dataset.sort; if (st.sort === k) st.dir = st.dir === 'asc' ? 'desc' : 'asc'; else { st.sort = k; st.dir = ['files', 'features', 'flash', 'psram', 'sram', 'frequency'].includes(k) ? 'desc' : 'asc'; } render(); return; }
      const fi = e.target.closest('.fi.fclick');
      if (fi) { e.preventDefault(); toggle('feat', fi.dataset.fname); return; }
      const tg = e.target.closest('.tag[data-tag]');
      if (tg) { e.preventDefault(); toggle('tags', tg.dataset.tag); return; }
      if (e.target.id === 'clearall') { e.preventDefault(); reset(); }
    });
    $('#sort').innerHTML = SORTS.map(([k, l]) => `<option value="${k}">${l}</option>`).join('');
    $('#sort').addEventListener('change', (e) => { st.sort = e.target.value; render(); });
    $('#dir').addEventListener('click', () => { st.dir = st.dir === 'asc' ? 'desc' : 'asc'; render(); });
    const vl = $('#vlist'); if (vl) vl.addEventListener('click', () => setView('list'));
    $('#vtable').addEventListener('click', () => setView('table'));
    $('#vcards').addEventListener('click', () => setView('cards'));
    $('#csv').addEventListener('click', exportCSV);
    $('#reset').addEventListener('click', reset);
    $('#colsbtn').addEventListener('click', (e) => { e.stopPropagation(); colsOpen ? closeCols() : openCols(); });
    $('#colsclose').addEventListener('click', () => closeCols());
    $('#colsdone').addEventListener('click', () => closeCols());
    $('#colsreset').addEventListener('click', () => {
      st.cols = new Set(COLS.filter((x) => x[2]).map((x) => x[0]));
      $$('#colslist input').forEach((i) => { i.checked = st.cols.has(i.value); });
      render();
    });
    $('#cscrim').addEventListener('click', () => closeCols());
    // desktop popover: a click outside the panel (and not on its button) closes it
    document.addEventListener('click', (e) => {
      if (!colsOpen || isNarrow()) return;
      if (e.target.closest('#colspanel') || e.target.closest('#colsbtn')) return;
      closeCols(false);
    });
    window.addEventListener('resize', () => { if (colsOpen) placeCols(); });
    window.addEventListener('scroll', () => { if (colsOpen && !isNarrow()) placeCols(); }, { passive: true });
    $('#results').addEventListener('keydown', (e) => { const fi = e.target.closest && e.target.closest('.fi.fclick'); if (fi && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); toggle('feat', fi.dataset.fname); } });
    $('#colslist').innerHTML = COLS.filter((c) => c[0] !== 'model' && c[0] !== 'features').map(([k, l]) => `<label><input type="checkbox" value="${k}" ${st.cols.has(k) ? 'checked' : ''}><span>${esc(l || 'Image')}</span></label>`).join('');
    $('#colslist').addEventListener('change', (e) => { e.target.checked ? st.cols.add(e.target.value) : st.cols.delete(e.target.value); render(); });
    window.addEventListener('hashchange', () => { readHash(); qi.value = st.q; render(); });
    const fbtn = $('#fbtn'); if (fbtn) fbtn.addEventListener('click', () => { if (drawerOpen) closeDrawer(); else { if (colsOpen) closeCols(false); openDrawer(); } });
    const fscrim = $('#fscrim'); if (fscrim) fscrim.addEventListener('click', closeDrawer);
    const fclose = $('#fclose'); if (fclose) fclose.addEventListener('click', closeDrawer);
    const fclear = $('#fclear'); if (fclear) fclear.addEventListener('click', () => { reset(); });
    const fapply = $('#fapply'); if (fapply) fapply.addEventListener('click', closeDrawer);
    window.addEventListener('resize', () => {
      if (!isNarrow() && drawerOpen) closeDrawer();
      if (!isNarrow() && lastCompute && !$('#facets').children.length) renderFacets(lastCompute.counts);
    });
  }
  function reset() { st.q = ''; st.f = {}; st.sort = 'size'; st.dir = 'asc'; $('#q').value = ''; render(); }

  // ---------- hover preview (mouse + fine pointer only; tap opens the detail page)
  const POP_KEYS = [['size', 'Size'], ['resolution', 'Resolution'], ['panel', 'Panel'], ['driver_ic', 'Display driver'], ['touch_ic', 'Touch IC'],
    ['mcu', 'MCU'], ['coprocessor', 'Co-processor'], ['frequency', 'CPU'], ['sram', 'SRAM'], ['dimensions', 'Dimensions'], ['voltage', 'Supply'], ['power', 'Power']];
  const pop = document.createElement('div');
  pop.className = 'pop'; pop.setAttribute('role', 'tooltip'); pop.id = 'boardpop';
  document.body.appendChild(pop);
  let popTimer = null, popFor = null, lastPointer = 'mouse';
  function popHTML(m) {
    const p = m.params, im = m.images.find((i) => i.kind === 'photo') || m.images[0];
    const rows = POP_KEYS.filter(([k]) => p[k]).map(([k, l]) => `<dt>${l}</dt><dd title="${esc(p[k])}">${esc(String(p[k]).length > 60 ? String(p[k]).slice(0, 58) + '…' : p[k])}</dd>`).join('');
    const feats = m.features || [];
    const warn = m.notes.find((n) => n.level === 'warning');
    return `<div class="ph ${im ? '' : 'none'}">${im ? `<img src="${esc(im.thumb || im.src)}" data-hd="${esc(im.src)}" width="${im.w || 800}" height="${im.h || 600}" decoding="async" alt="${esc(m.model + ' – ' + m.vendor + ' ESP32 display board')}">${im.kind !== 'photo' ? `<div class="src">${esc(im.kind)} · ${esc(im.note || '')}</div>` : ''}` : 'no photo available'}</div>
      <div class="inf"><h3>${esc(m.model)}</h3><div class="sub">${esc([m.vendor, p.category].filter(Boolean).join(' · '))}</div>
      <dl>${rows}</dl>
      ${feats.length ? `<h4>Ports, connectors &amp; interfaces</h4><ul class="pfeat">${feats.map((f) => `<li class="fc-${esc(f.category)}"><svg width="16" height="16" aria-hidden="true"><use href="${FEAT_SPRITE}#f-${esc(f.icon)}"/></svg><span>${esc(f.label)}</span></li>`).join('')}</ul>` : ''}
      ${warn ? `<div class="warnline">⚠ ${esc(warn.text.split('. ')[0])}.</div>` : ''}</div>`;
  }
  function placePop(anchor) {
    const r = anchor.getBoundingClientRect(), vw = window.innerWidth, vh = window.innerHeight, gap = 14;
    const pw = pop.offsetWidth, ph = pop.offsetHeight;
    let x = r.right + gap;
    if (x + pw > vw - 8) x = r.left - gap - pw;
    if (x < 8) x = Math.max(8, Math.min(vw - pw - 8, r.left));
    let y = r.top + r.height / 2 - ph / 2;
    if (x < r.right && x + pw > r.left) y = r.bottom + gap + ph > vh - 8 ? r.top - gap - ph : r.bottom + gap;   // overlapping horizontally → above/below
    y = Math.max(8, Math.min(vh - ph - 8, y));
    pop.style.left = Math.round(x) + 'px'; pop.style.top = Math.round(y) + 'px';
  }
  function showPop(anchor) {
    const m = BYID[anchor.dataset.pv];
    if (!m) return;
    popFor = anchor;
    pop.innerHTML = popHTML(m);
    pop.classList.add('on');
    anchor.setAttribute('aria-describedby', 'boardpop');
    placePop(anchor);
    const img = pop.querySelector('img[data-hd]');
    if (img && img.dataset.hd !== img.getAttribute('src')) { const hd = new Image(); hd.onload = () => { if (popFor === anchor) { img.src = hd.src; placePop(anchor); } }; hd.src = img.dataset.hd; }
    if (img) img.onload = () => { if (popFor === anchor) placePop(anchor); };
  }
  function hidePop() { clearTimeout(popTimer); if (popFor) popFor.removeAttribute('aria-describedby'); popFor = null; pop.classList.remove('on'); }
  function bindPop() {
    const res = $('#results');
    res.addEventListener('pointerover', (e) => {
      lastPointer = e.pointerType || 'mouse';
      const a = e.target.closest('[data-pv]');
      if (!a || lastPointer !== 'mouse' || !finePointer()) return;
      if (a === popFor) return;
      clearTimeout(popTimer);
      popTimer = setTimeout(() => showPop(a), 280);
    });
    res.addEventListener('pointerout', (e) => { const a = e.target.closest('[data-pv]'); if (!a || (e.relatedTarget && a.contains(e.relatedTarget))) return; hidePop(); });
    res.addEventListener('focusin', (e) => { const a = e.target.closest('[data-pv]'); if (a && lastPointer !== 'touch' && finePointer()) { clearTimeout(popTimer); popTimer = setTimeout(() => showPop(a), 150); } });
    res.addEventListener('focusout', hidePop);
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape') hidePop(); });
    document.addEventListener('pointerdown', () => { if (popFor) hidePop(); }, { capture: true });
    window.addEventListener('scroll', () => { if (popFor) hidePop(); }, { passive: true, capture: true });
    window.addEventListener('resize', () => { if (popFor) hidePop(); });
  }

  if (/^#model=/.test(location.hash)) { location.replace(modelURL(decodeURIComponent(location.hash.slice(7)))); return; }   // legacy #model=<id> links
  header('models');
  bindTips();
  readHash();
  Promise.all([getJSON('data/models.json'), getJSON('data/meta.json'), loadIndex('data/search-models.json', MODEL_INDEX_OPTS)]).then(([models, meta, idx]) => {
    MODELS = models; META = meta; INDEX = idx;
    models.forEach((m) => { BYID[m.id] = m; (m.features || []).forEach((f) => { FEATBYNAME[f.name] = f; }); });
    const c = meta.counts;
    const nVendors = Object.keys(c).length;
    const updated = esc(meta.generated.slice(0, 10));
    $('#stats').innerHTML = `<span class="hero-compact"><b>${models.length}</b> boards · ${nVendors} manufacturers · updated ${updated}</span>`
      + `<span class="hero-full"><span><b>${models.length}</b> boards</span>` + Object.entries(c).map(([v, n]) => `<span>${esc(v)}: <b>${n}</b></span>`).join('')
      + `<span><b>${meta.archives}</b> archives (${fmtBytes(meta.archive_bytes)})</span><span><b>${meta.hosted_blobs}</b> docs hosted</span><span>updated <b>${updated}</b></span></span>`;
    bind();
    bindPop();
    render();
    footer(meta);
  }).catch((e) => { $('#results').innerHTML = `<div class="empty">failed to load data: ${esc(e.message)}<br>serve the site over http (python3 -m http.server -d site)</div>`; });
})();
