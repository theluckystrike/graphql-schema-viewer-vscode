'use strict';
// View model for GraphQL Schema & ERD Viewer: pagination, search/filter, relations, directives and lint findings.

class GqlViewModel {
  constructor(parsed, name, fileSize) {
    this.parsed = parsed;
    this.name = name;
    this.fileSize = fileSize;
    this.filter = { text: '', status: '' };
    this.filtered = parsed.types.slice();
  }

  summary() {
    const s = this.parsed.stats;
    return {
      name: this.name,
      fileSize: this.fileSize,
      typeCount: s.typeCount,
      operationCount: s.operationCount,
      relationCount: s.relationCount,
      deprecationCount: s.deprecationCount,
      directiveCount: s.directiveCount,
      errorCount: s.errorCount,
      warningCount: s.warningCount,
      relations: this.parsed.relations.slice(0, 400),
      deprecations: this.parsed.deprecations.slice(0, 200),
      directiveUsages: this.parsed.directiveUsages.slice(0, 200),
      findings: this.parsed.findings.slice(0, 400),
    };
  }

  totalCount() {
    return this.parsed.types.length;
  }

  count() {
    return this.filtered.length;
  }

  setFilter(f) {
    const text = f && typeof f.text === 'string' ? f.text.trim().toLowerCase() : '';
    const status = f && typeof f.status === 'string' ? f.status.trim() : '';
    this.filter = { text, status };
    this.filtered = this.parsed.types.filter((t) => {
      if (status === 'error' && t.status !== 'error') return false;
      if (status === 'warning' && t.status !== 'warning') return false;
      if (status === 'ok' && t.status !== 'ok') return false;
      if (text) {
        const fNames = t.fields.map((x) => `${x.name} ${x.type}`).join(' ');
        const hay = `${t.kind} ${t.name} ${t.implements.join(' ')} ${fNames}`.toLowerCase();
        if (!hay.includes(text)) return false;
      }
      return true;
    });
    return this.filtered.length;
  }

  rows(from, limit) {
    const start = Math.max(0, Number(from) || 0);
    const n = Math.max(1, Math.min(500, Number(limit) || 100));
    return this.filtered.slice(start, start + n).map((t) => ({
      index: t.index,
      kind: t.kind,
      name: t.name,
      implements: t.implements.join(', ') || '-',
      fieldCount: t.fieldCount,
      deprecatedCount: t.deprecatedCount,
      errorCount: t.errorCount,
      warningCount: t.warningCount,
      status: t.status,
      line: t.line,
    }));
  }

  detail(index) {
    const t = this.parsed.types.find((x) => x.index === index) || this.parsed.types[0] || null;
    if (!t) return null;
    return {
      index: t.index,
      kind: t.kind,
      name: t.name,
      description: t.description,
      implements: t.implements,
      fields: t.fields,
      values: t.values,
      members: t.members,
      directives: t.directives,
      line: t.line,
      errorCount: t.errorCount,
      warningCount: t.warningCount,
      status: t.status,
      findings: t.findings,
      rawSdl: t.rawSdl,
    };
  }
}

module.exports = { GqlViewModel };
