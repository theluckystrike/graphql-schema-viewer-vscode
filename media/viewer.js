/* global acquireVsCodeApi */
(function () {
  'use strict';
  const vscode = acquireVsCodeApi();
  const app = document.getElementById('app');

  let state = {
    name: '',
    summary: null,
    pageSize: 100,
    page: 0,
    total: 0,
    rows: [],
    selected: null,
    tab: 'types',
    req: 0,
  };

  function esc(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function post(msg) {
    state.req += 1;
    vscode.postMessage({ ...msg, req: state.req });
  }

  function fmtSize(n) {
    if (n >= 1048576) return `${(n / 1048576).toFixed(1)} MB`;
    if (n >= 1024) return `${(n / 1024).toFixed(1)} KB`;
    return `${n} B`;
  }

  function renderShell() {
    const s = state.summary;
    const errChip = s.errorCount > 0 ? `<span class="chip bad"><b>Errors:</b> ${s.errorCount}</span>` : '<span class="chip"><b>Lint:</b> OK</span>';
    const warnChip = s.warningCount > 0 ? `<span class="chip warn"><b>Warnings:</b> ${s.warningCount}</span>` : '';

    app.innerHTML = `
      <div class="top">
        <div class="title">
          <span class="name">${esc(state.name)}</span>
          <span class="kind">GraphQL SDL · ${fmtSize(s.fileSize)} · 100% offline</span>
        </div>
        <div class="summary">
          <span class="chip"><b>Definitions:</b> ${s.typeCount}</span>
          <span class="chip"><b>Operations:</b> ${s.operationCount}</span>
          <span class="chip"><b>Relations:</b> ${s.relationCount}</span>
          <span class="chip"><b>Deprecated:</b> ${s.deprecationCount}</span>
          ${errChip}${warnChip}
        </div>
        <div class="toolbar">
          <input id="q" type="search" placeholder="Filter by type, kind or field name..." />
          <select id="statusFilter">
            <option value="">All statuses</option>
            <option value="error">Has errors</option>
            <option value="warning">Has warnings</option>
            <option value="ok">Clean</option>
          </select>
          <button id="filterBtn" type="button">Filter</button>
          <span class="sep"></span>
          <div id="protools"></div>
        </div>
        <div class="tabs">
          <button class="tab on" data-tab="types" type="button">Types &amp; Operations (${s.typeCount})</button>
          <button class="tab" data-tab="erd" type="button">Relationships / ERD (${s.relationCount})</button>
          <button class="tab" data-tab="findings" type="button">Schema Lint (${s.errorCount + s.warningCount})</button>
        </div>
        <div id="hint" class="hint"></div>
      </div>
      <div class="main">
        <div id="leftPane" class="tablewrap"></div>
        <div id="detail" class="detail"><p class="muted">Select a GraphQL definition to inspect fields, arguments, directives and lint checks.</p></div>
      </div>
      <div class="pager">
        <button id="prev" type="button">Prev</button>
        <span id="pageInfo"></span>
        <button id="next" type="button">Next</button>
      </div>
    `;

    const q = document.getElementById('q');
    const stSel = document.getElementById('statusFilter');
    const runFilter = () => {
      state.page = 0;
      post({ type: 'filter', filter: { text: q.value, status: stSel.value } });
    };
    document.getElementById('filterBtn').addEventListener('click', runFilter);
    q.addEventListener('keydown', (e) => { if (e.key === 'Enter') runFilter(); });
    stSel.addEventListener('change', runFilter);

    document.querySelectorAll('.tab').forEach((btn) => {
      btn.addEventListener('click', () => {
        document.querySelectorAll('.tab').forEach((b) => b.classList.remove('on'));
        btn.classList.add('on');
        state.tab = btn.dataset.tab;
        renderPane();
      });
    });

    document.getElementById('prev').addEventListener('click', () => {
      if (state.page > 0) { state.page -= 1; loadPage(); }
    });
    document.getElementById('next').addEventListener('click', () => {
      if ((state.page + 1) * state.pageSize < state.total) { state.page += 1; loadPage(); }
    });
  }

  function loadPage() {
    post({ type: 'page', from: state.page * state.pageSize, n: state.pageSize });
  }

  function renderPane() {
    const left = document.getElementById('leftPane');
    const pager = document.querySelector('.pager');
    const s = state.summary;

    if (state.tab === 'erd') {
      pager.style.display = 'none';
      const relRows = (s.relations || []).map((r) => `<tr>
        <td><strong>${esc(r.from)}</strong></td>
        <td><code>${esc(r.field)}</code></td>
        <td><strong>${esc(r.to)}</strong></td>
        <td><code>${esc(r.cardinality)}</code></td>
        <td class="num">${r.line}</td>
      </tr>`).join('');
      const depRows = (s.deprecations || []).map((d) => `<tr>
        <td><code>${esc(d.target)}</code></td>
        <td>${esc(d.reason)}</td>
        <td class="num">${d.line}</td>
      </tr>`).join('');
      const dirRows = (s.directiveUsages || []).map((d) => `<tr>
        <td><code>${esc(d.directive)}</code></td>
        <td>${esc(d.target)}</td>
        <td><code>${esc(d.args)}</code></td>
        <td class="num">${d.line}</td>
      </tr>`).join('');
      left.innerHTML = `
        <div class="attr-head" style="padding:8px 8px 0;"><strong>Type Relationships (ERD)</strong></div>
        <table id="grid">
          <thead><tr><th>Source Type</th><th>Field / Edge</th><th>Target Type</th><th>Cardinality</th><th class="num">Line</th></tr></thead>
          <tbody>${relRows || '<tr><td colspan="5" class="muted">No type relationships detected.</td></tr>'}</tbody>
        </table>
        <div class="attr-head" style="padding:12px 8px 0;"><strong>Deprecated Fields &amp; Values</strong></div>
        <table class="splits">
          <thead><tr><th>Target</th><th>Reason</th><th class="num">Line</th></tr></thead>
          <tbody>${depRows || '<tr><td colspan="3" class="muted">No @deprecated items.</td></tr>'}</tbody>
        </table>
        <div class="attr-head" style="padding:12px 8px 0;"><strong>Directive Usages</strong></div>
        <table class="splits">
          <thead><tr><th>Directive</th><th>Target</th><th>Arguments</th><th class="num">Line</th></tr></thead>
          <tbody>${dirRows || '<tr><td colspan="4" class="muted">No directive usages.</td></tr>'}</tbody>
        </table>
      `;
      return;
    }

    if (state.tab === 'findings') {
      pager.style.display = 'none';
      const fRows = (s.findings || []).map((f) => `<tr>
        <td class="${f.severity === 'error' ? 'bad' : ''}">${esc(f.severity.toUpperCase())}</td>
        <td>${esc(f.category)}</td>
        <td>${esc(f.typeName)}</td>
        <td class="num">${f.line}</td>
        <td>${esc(f.finding)}</td>
      </tr>`).join('');
      left.innerHTML = fRows
        ? `<table id="grid"><thead><tr><th>Severity</th><th>Category</th><th>Type</th><th class="num">Line</th><th>Finding</th></tr></thead><tbody>${fRows}</tbody></table>`
        : '<p class="muted" style="padding:12px;">All GraphQL schema lint checks passed.</p>';
      return;
    }

    pager.style.display = 'flex';
    const body = state.rows.map((r) => {
      const sel = state.selected === r.index ? ' class="sel"' : '';
      const eBadge = r.errorCount ? `<span class="badge-mismatch">ERR (${r.errorCount})</span>` : '';
      const wBadge = r.warningCount ? `<span class="badge-muted">WARN (${r.warningCount})</span>` : '';
      const statusCls = r.status === 'error' ? 'bad' : (r.status === 'ok' ? 'ok' : '');
      return `<tr data-idx="${r.index}"${sel}>
        <td class="num">${r.index}</td>
        <td><code>${esc(r.kind)}</code></td>
        <td><strong>${esc(r.name)}</strong>${eBadge}${wBadge}</td>
        <td>${esc(r.implements)}</td>
        <td class="num">${r.fieldCount}</td>
        <td class="num">${r.deprecatedCount}</td>
        <td class="${statusCls}">${esc(r.status.toUpperCase())}</td>
      </tr>`;
    }).join('');
    left.innerHTML = `<table id="grid">
      <thead><tr><th class="num">#</th><th>Kind</th><th>Name</th><th>Implements</th><th class="num">Fields</th><th class="num">Deprecated</th><th>Status</th></tr></thead>
      <tbody>${body || '<tr><td colspan="7" class="muted">No matching definitions.</td></tr>'}</tbody>
    </table>`;

    left.querySelectorAll('tbody tr[data-idx]').forEach((tr) => {
      tr.addEventListener('click', () => {
        const idx = Number(tr.dataset.idx);
        state.selected = idx;
        left.querySelectorAll('tbody tr').forEach((row) => row.classList.toggle('sel', Number(row.dataset.idx) === idx));
        post({ type: 'detail', index: idx });
      });
    });

    const pages = Math.max(1, Math.ceil(state.total / state.pageSize));
    document.getElementById('pageInfo').textContent = `Page ${state.page + 1} of ${pages} (${state.total} definitions)`;
    document.getElementById('prev').disabled = state.page <= 0;
    document.getElementById('next').disabled = (state.page + 1) * state.pageSize >= state.total;
  }

  function renderDetail(d) {
    const el = document.getElementById('detail');
    if (!d) {
      el.innerHTML = '<p class="muted">No definition selected.</p>';
      return;
    }
    const pairs = [
      ['Kind', d.kind],
      ['Name', d.name],
      ['Implements', (d.implements || []).join(', ') || '-'],
      ['Description', d.description || '(none)'],
      ['Line', `L${d.line}`],
      ['Status', d.status.toUpperCase()],
    ];
    const rows = pairs.map(([k, v]) => `<tr><td><strong>${esc(k)}</strong></td><td><code>${esc(v)}</code></td></tr>`).join('');
    const fieldRows = (d.fields || []).map((f) => {
      const argStr = f.args && f.args.length ? `(${f.args.map((a) => `${a.name}: ${a.type}`).join(', ')})` : '';
      return `<tr><td><code>${esc(f.name)}${esc(argStr)}</code>${f.deprecated ? ' <span class="badge-muted">DEPRECATED</span>' : ''}</td><td><code>${esc(f.type)}</code></td></tr>`;
    }).join('');
    const fItems = (d.findings || []).map((f) => `<li class="${f.severity === 'error' ? 'bad' : ''}"><strong>[${esc(f.severity.toUpperCase())}] ${esc(f.category)}:</strong> ${esc(f.finding)}</li>`).join('');
    el.innerHTML = `
      <div class="dhead"><strong>${esc(d.kind)} ${esc(d.name)}</strong><span class="muted">L${d.line}</span></div>
      <table class="splits"><thead><tr><th>Property</th><th>Value</th></tr></thead><tbody>${rows}</tbody></table>
      ${fieldRows ? `<div class="attr-head"><strong>Fields (${d.fields.length})</strong></div><table class="splits"><thead><tr><th>Field</th><th>Type</th></tr></thead><tbody>${fieldRows}</tbody></table>` : ''}
      ${fItems ? `<div class="attr-head"><strong>Lint Findings (${d.findings.length})</strong></div><ul class="findings-list">${fItems}</ul>` : ''}
      <div class="attr-head"><strong>Raw SDL</strong></div>
      <pre class="attr-json">${esc(d.rawSdl || '')}</pre>
    `;
  }

  window.addEventListener('message', (ev) => {
    const m = ev.data;
    if (!m || typeof m !== 'object') return;
    switch (m.type) {
      case 'init':
        if (m.error) {
          app.innerHTML = `<div class="error"><strong>Could not open ${esc(m.name)}</strong><p>${esc(m.error)}</p></div>`;
          return;
        }
        state.name = m.name;
        state.summary = m.summary;
        state.pageSize = m.pageSize || 100;
        state.page = 0;
        renderShell();
        loadPage();
        return;
      case 'pageResult':
        state.total = m.total;
        state.rows = m.rows || [];
        renderPane();
        if (state.rows.length && state.selected == null) {
          state.selected = state.rows[0].index;
          post({ type: 'detail', index: state.selected });
        }
        return;
      case 'filterResult':
        state.total = m.count;
        document.getElementById('hint').textContent = m.count < m.total ? `Showing ${m.count} of ${m.total} definitions.` : '';
        loadPage();
        return;
      case 'detailResult':
        renderDetail(m.detail);
        return;
      case 'zovoAlso': {
        const anchor = m.anchor && document.getElementById(m.anchor);
        if (anchor && m.html) {
          const old = document.querySelector('.zovo-also');
          if (old) old.remove();
          anchor.insertAdjacentHTML('afterend', m.html);
        }
        return;
      }
      case 'hint':
        if (document.getElementById('hint')) document.getElementById('hint').textContent = m.text || '';
        return;
      default:
    }
  });

  post({ type: 'ready' });
})();
