'use strict';
// Pure-JS offline GraphQL SDL parser, type-relationship ERD builder, directive/deprecation extractor,
// schema linter and Markdown/CSV report builders. Zero external dependencies.

const BUILTIN_SCALARS = new Set(['ID', 'String', 'Int', 'Float', 'Boolean']);
const ROOT_TYPES = new Set(['Query', 'Mutation', 'Subscription']);

function lineNumberAt(text, offset) {
  let line = 1;
  for (let i = 0; i < offset && i < text.length; i += 1) {
    if (text.charCodeAt(i) === 10) line += 1;
  }
  return line;
}

function stripCommentsAndTokenize(src) {
  const text = String(src || '').replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  const tokens = [];
  let i = 0;
  const n = text.length;

  while (i < n) {
    const ch = text[i];
    if (ch === ' ' || ch === '\t' || ch === '\n' || ch === ',') {
      i += 1;
      continue;
    }
    if (ch === '#') {
      while (i < n && text[i] !== '\n') i += 1;
      continue;
    }
    if (text.startsWith('"""', i)) {
      const start = i;
      i += 3;
      let val = '';
      while (i < n && !text.startsWith('"""', i)) {
        if (text[i] === '\\' && text.startsWith('\\"""', i)) {
          val += '"""';
          i += 4;
        } else {
          val += text[i];
          i += 1;
        }
      }
      if (text.startsWith('"""', i)) i += 3;
      tokens.push({ type: 'STRING', value: val.trim(), offset: start, end: i });
      continue;
    }
    if (ch === '"') {
      const start = i;
      i += 1;
      let val = '';
      while (i < n && text[i] !== '"' && text[i] !== '\n') {
        if (text[i] === '\\' && i + 1 < n) {
          val += text[i + 1];
          i += 2;
        } else {
          val += text[i];
          i += 1;
        }
      }
      if (text[i] === '"') i += 1;
      tokens.push({ type: 'STRING', value: val.trim(), offset: start, end: i });
      continue;
    }
    if ('{}()[]:!=@|&'.includes(ch)) {
      tokens.push({ type: 'PUNCT', value: ch, offset: i, end: i + 1 });
      i += 1;
      continue;
    }
    if (/[A-Za-z_0-9.-]/.test(ch)) {
      const start = i;
      while (i < n && /[A-Za-z0-9_.-]/.test(text[i])) i += 1;
      tokens.push({ type: 'NAME', value: text.slice(start, i), offset: start, end: i });
      continue;
    }
    i += 1;
  }
  return { text, tokens };
}

function unwrapType(typeStr) {
  const clean = String(typeStr || '').trim();
  const isList = clean.includes('[');
  const nonNull = clean.endsWith('!');
  const baseName = clean.replace(/[[\]!]/g, '').trim();
  return { raw: clean, baseName, isList, nonNull };
}

function parseGraphqlSchema(input, fileName = 'schema.graphql') {
  const { text, tokens } = stripCommentsAndTokenize(Buffer.isBuffer(input) ? input.toString('utf8') : String(input || ''));
  let pos = 0;

  const peek = (k = 0) => tokens[pos + k] || null;
  const next = () => tokens[pos++] || null;
  const isPunct = (v) => peek() && peek().type === 'PUNCT' && peek().value === v;
  const isName = (v) => peek() && peek().type === 'NAME' && (!v || peek().value === v);

  function parseBalanced(open, close) {
    if (!isPunct(open)) return '';
    const startTok = next();
    let depth = 1;
    let endOff = startTok.end;
    while (pos < tokens.length && depth > 0) {
      const t = next();
      endOff = t.end;
      if (t.type === 'PUNCT' && t.value === open) depth += 1;
      else if (t.type === 'PUNCT' && t.value === close) depth -= 1;
    }
    return text.slice(startTok.offset, endOff);
  }

  function parseDirectives() {
    const dirs = [];
    while (isPunct('@')) {
      const atTok = next();
      const nameTok = next();
      const name = nameTok ? nameTok.value : '';
      let argsRaw = '';
      let reason = '';
      if (isPunct('(')) {
        argsRaw = parseBalanced('(', ')');
        const m = argsRaw.match(/reason\s*:\s*"([^"]*)"/);
        if (m) reason = m[1];
      }
      dirs.push({ name, argsRaw, reason, line: lineNumberAt(text, atTok.offset) });
    }
    return dirs;
  }

  function parseTypeRef() {
    let out = '';
    if (isPunct('[')) {
      out += next().value;
      out += parseTypeRef();
      if (isPunct(']')) out += next().value;
    } else if (peek() && peek().type === 'NAME') {
      out += next().value;
    }
    if (isPunct('!')) out += next().value;
    return out;
  }

  function skipDefaultValue() {
    if (!isPunct('=')) return '';
    const eq = next();
    const startOff = eq.offset;
    let endOff = eq.end;
    if (isPunct('{')) {
      parseBalanced('{', '}');
      endOff = tokens[pos - 1].end;
    } else if (isPunct('[')) {
      parseBalanced('[', ']');
      endOff = tokens[pos - 1].end;
    } else if (peek()) {
      endOff = next().end;
    }
    return text.slice(startOff, endOff).trim();
  }

  function parseArgs() {
    const args = [];
    if (!isPunct('(')) return args;
    next(); // (
    while (pos < tokens.length && !isPunct(')')) {
      let desc = '';
      if (peek() && peek().type === 'STRING') desc = next().value;
      const nameTok = next();
      if (!nameTok) break;
      if (isPunct(':')) next();
      const typeStr = parseTypeRef();
      const defVal = skipDefaultValue();
      const directives = parseDirectives();
      args.push({
        name: nameTok.value,
        type: typeStr,
        typeInfo: unwrapType(typeStr),
        defaultValue: defVal,
        description: desc,
        directives,
      });
    }
    if (isPunct(')')) next();
    return args;
  }

  function parseFieldsBlock() {
    const fields = [];
    if (!isPunct('{')) return fields;
    next(); // {
    while (pos < tokens.length && !isPunct('}')) {
      let desc = '';
      if (peek() && peek().type === 'STRING') desc = next().value;
      const nameTok = next();
      if (!nameTok) break;
      const line = lineNumberAt(text, nameTok.offset);
      const args = isPunct('(') ? parseArgs() : [];
      let typeStr = '';
      if (isPunct(':')) {
        next();
        typeStr = parseTypeRef();
      }
      const defVal = skipDefaultValue();
      const directives = parseDirectives();
      const deprecatedDir = directives.find((d) => d.name === 'deprecated') || null;
      fields.push({
        name: nameTok.value,
        type: typeStr,
        typeInfo: unwrapType(typeStr),
        args,
        defaultValue: defVal,
        description: desc,
        directives,
        deprecated: !!deprecatedDir,
        deprecationReason: deprecatedDir ? deprecatedDir.reason : '',
        line,
      });
    }
    if (isPunct('}')) next();
    return fields;
  }

  const definitions = [];
  const customDirectives = [];

  while (pos < tokens.length) {
    let description = '';
    const startOffset = peek().offset;
    if (peek() && peek().type === 'STRING') {
      description = next().value;
    }
    if (!peek()) break;
    let isExtend = false;
    if (isName('extend')) {
      isExtend = true;
      next();
    }
    const kwTok = peek();
    if (!kwTok || kwTok.type !== 'NAME') {
      next();
      continue;
    }
    const kind = kwTok.value;
    if (!['type', 'interface', 'input', 'enum', 'union', 'scalar', 'directive', 'schema'].includes(kind)) {
      next();
      continue;
    }
    next();
    const defLine = lineNumberAt(text, kwTok.offset);

    if (kind === 'schema') {
      const directives = parseDirectives();
      const fields = parseFieldsBlock();
      const endOff = tokens[pos - 1] ? tokens[pos - 1].end : kwTok.end;
      definitions.push({
        kind: 'schema',
        name: 'schema',
        isExtend,
        description,
        implements: [],
        fields,
        values: [],
        members: [],
        directives,
        line: defLine,
        rawSdl: text.slice(startOffset, endOff).trim(),
      });
      continue;
    }

    if (kind === 'directive') {
      if (isPunct('@')) next();
      const nameTok = next();
      const name = nameTok ? `@${nameTok.value}` : '@directive';
      const args = isPunct('(') ? parseArgs() : [];
      const locations = [];
      if (isName('repeatable')) next();
      if (isName('on')) {
        next();
        while (peek() && (peek().type === 'NAME' || isPunct('|'))) {
          if (isPunct('|')) { next(); continue; }
          locations.push(next().value);
          if (!isPunct('|')) break;
        }
      }
      const endOff = tokens[pos - 1] ? tokens[pos - 1].end : kwTok.end;
      customDirectives.push({ name, args, locations, description, line: defLine });
      definitions.push({
        kind: 'directive',
        name,
        isExtend,
        description,
        implements: [],
        fields: [],
        values: locations,
        members: [],
        directives: [],
        line: defLine,
        rawSdl: text.slice(startOffset, endOff).trim(),
      });
      continue;
    }

    const nameTok = next();
    const name = nameTok ? nameTok.value : 'Unnamed';
    const impls = [];
    if (isName('implements')) {
      next();
      while (peek() && (peek().type === 'NAME' || isPunct('&'))) {
        if (isPunct('&')) { next(); continue; }
        impls.push(next().value);
        if (!isPunct('&')) break;
      }
    }
    const directives = parseDirectives();
    let fields = [];
    let values = [];
    let members = [];

    if (kind === 'type' || kind === 'interface' || kind === 'input') {
      fields = parseFieldsBlock();
    } else if (kind === 'enum') {
      if (isPunct('{')) {
        next();
        while (pos < tokens.length && !isPunct('}')) {
          let vDesc = '';
          if (peek() && peek().type === 'STRING') vDesc = next().value;
          const vTok = next();
          if (!vTok) break;
          const vDirs = parseDirectives();
          const dep = vDirs.find((d) => d.name === 'deprecated') || null;
          values.push({
            name: vTok.value,
            description: vDesc,
            directives: vDirs,
            deprecated: !!dep,
            deprecationReason: dep ? dep.reason : '',
            line: lineNumberAt(text, vTok.offset),
          });
        }
        if (isPunct('}')) next();
      }
    } else if (kind === 'union') {
      if (isPunct('=')) {
        next();
        while (peek() && (peek().type === 'NAME' || isPunct('|'))) {
          if (isPunct('|')) { next(); continue; }
          members.push(next().value);
          if (!isPunct('|')) break;
        }
      }
    }

    const endOff = tokens[pos - 1] ? tokens[pos - 1].end : kwTok.end;
    definitions.push({
      kind,
      name,
      isExtend,
      description,
      implements: impls,
      fields,
      values,
      members,
      directives,
      line: defLine,
      rawSdl: text.slice(startOffset, endOff).trim(),
    });
  }

  const definedTypeNames = new Set(definitions.filter((d) => d.kind !== 'directive' && d.kind !== 'schema').map((d) => d.name));
  const referencedTypes = new Set();
  const relations = [];
  const deprecations = [];
  const directiveUsages = [];
  const findings = [];

  // Collect references, relations, directives, deprecations
  for (const def of definitions) {
    def.findings = [];
    const addFinding = (severity, category, message, line = def.line) => {
      const f = { severity, category, typeName: def.name, line, finding: message };
      def.findings.push(f);
      findings.push(f);
    };

    for (const d of def.directives) {
      directiveUsages.push({ directive: `@${d.name}`, target: def.name, args: d.argsRaw || '-', line: d.line });
    }
    for (const iface of def.implements) {
      referencedTypes.add(iface);
      relations.push({ from: def.name, field: 'implements', to: iface, cardinality: 'implements', line: def.line });
    }
    for (const m of def.members) {
      referencedTypes.add(m);
      relations.push({ from: def.name, field: 'union', to: m, cardinality: 'member', line: def.line });
    }

    if (!def.description && !ROOT_TYPES.has(def.name) && def.kind !== 'schema') {
      addFinding('warning', 'Documentation', `${def.kind} "${def.name}" is missing a schema description.`);
    }
    if ((def.kind === 'type' || def.kind === 'interface' || def.kind === 'input') && def.fields.length === 0) {
      addFinding('error', 'Schema', `${def.kind} "${def.name}" defines no fields.`);
    }

    for (const f of def.fields) {
      const target = f.typeInfo.baseName;
      if (target && !BUILTIN_SCALARS.has(target)) {
        referencedTypes.add(target);
        if (definedTypeNames.has(target)) {
          relations.push({
            from: def.name,
            field: f.name,
            to: target,
            cardinality: f.typeInfo.isList ? '1:N' : (f.typeInfo.nonNull ? '1:1!' : '1:1?'),
            line: f.line,
          });
        }
      }
      for (const a of f.args) {
        if (a.typeInfo.baseName && !BUILTIN_SCALARS.has(a.typeInfo.baseName)) {
          referencedTypes.add(a.typeInfo.baseName);
        }
      }
      for (const d of f.directives) {
        directiveUsages.push({ directive: `@${d.name}`, target: `${def.name}.${f.name}`, args: d.argsRaw || '-', line: d.line });
      }
      if (f.deprecated) {
        deprecations.push({ target: `${def.name}.${f.name}`, reason: f.deprecationReason || '(no reason)', line: f.line });
        if (!f.deprecationReason) {
          addFinding('warning', 'Deprecation', `Field "${def.name}.${f.name}" is @deprecated without a reason argument.`, f.line);
        }
      }
      if (f.name === 'id' && f.typeInfo.baseName === 'ID' && !f.typeInfo.nonNull && def.kind !== 'input') {
        addFinding('warning', 'Nullability', `Field "${def.name}.id" is nullable (${f.type}); prefer ID! for primary identifiers.`, f.line);
      }
    }

    for (const v of def.values) {
      if (v && typeof v === 'object' && v.deprecated) {
        deprecations.push({ target: `${def.name}.${v.name}`, reason: v.deprecationReason || '(no reason)', line: v.line });
      }
    }
  }

  // Unused types check (excluding Query/Mutation/Subscription/schema/directive)
  for (const def of definitions) {
    if (ROOT_TYPES.has(def.name) || def.kind === 'schema' || def.kind === 'directive') continue;
    if (!referencedTypes.has(def.name)) {
      const f = {
        severity: 'warning',
        category: 'Unused Type',
        typeName: def.name,
        line: def.line,
        finding: `${def.kind} "${def.name}" is never referenced by any field, argument, interface or union.`,
      };
      def.findings.push(f);
      findings.push(f);
    }
  }

  const types = definitions.map((def, idx) => {
    const errCount = def.findings.filter((f) => f.severity === 'error').length;
    const warnCount = def.findings.filter((f) => f.severity === 'warning').length;
    return {
      index: idx + 1,
      ...def,
      fieldCount: def.fields.length || def.values.length || def.members.length,
      deprecatedCount: def.fields.filter((f) => f.deprecated).length,
      errorCount: errCount,
      warningCount: warnCount,
      status: errCount > 0 ? 'error' : (warnCount > 0 ? 'warning' : 'ok'),
    };
  });

  const queryType = types.find((t) => t.name === 'Query');
  const mutationType = types.find((t) => t.name === 'Mutation');
  const subscriptionType = types.find((t) => t.name === 'Subscription');
  const operationCount = (queryType ? queryType.fields.length : 0)
    + (mutationType ? mutationType.fields.length : 0)
    + (subscriptionType ? subscriptionType.fields.length : 0);

  return {
    fileName,
    types,
    relations,
    deprecations,
    directiveUsages,
    customDirectives,
    findings,
    stats: {
      typeCount: types.length,
      operationCount,
      relationCount: relations.length,
      deprecationCount: deprecations.length,
      directiveCount: directiveUsages.length + customDirectives.length,
      errorCount: findings.filter((f) => f.severity === 'error').length,
      warningCount: findings.filter((f) => f.severity === 'warning').length,
    },
  };
}

function buildAuditMarkdown(entries) {
  const lines = [
    '# GraphQL Schema Health & Breaking-Risk Audit',
    '',
    `Generated offline on ${new Date().toISOString().slice(0, 10)}.`,
    '',
    '## File Summary',
    '',
    '| File | Definitions | Operations | Relations | Deprecations | Errors | Warnings |',
    '| --- | ---: | ---: | ---: | ---: | ---: | ---: |',
  ];
  for (const e of entries) {
    const s = e.parsed.stats;
    lines.push(`| ${e.fileName} | ${s.typeCount} | ${s.operationCount} | ${s.relationCount} | ${s.deprecationCount} | ${s.errorCount} | ${s.warningCount} |`);
  }
  lines.push('', '## Findings', '');
  const allFindings = entries.flatMap((e) => e.parsed.findings.map((f) => ({ file: e.fileName, ...f })));
  if (!allFindings.length) {
    lines.push('All scanned GraphQL schemas passed health and lint checks.');
  } else {
    lines.push('| File | Severity | Category | Type | Line | Finding |');
    lines.push('| --- | --- | --- | --- | ---: | --- |');
    for (const f of allFindings) {
      lines.push(`| ${f.file} | ${f.severity.toUpperCase()} | ${f.category} | ${f.typeName} | ${f.line} | ${f.finding.replace(/\|/g, '\\|')} |`);
    }
  }
  return lines.join('\n') + '\n';
}

function buildDiffMarkdown(leftName, leftParsed, rightName, rightParsed) {
  const leftMap = new Map(leftParsed.types.map((t) => [t.name, t]));
  const rightMap = new Map(rightParsed.types.map((t) => [t.name, t]));
  const allNames = [...new Set([...leftMap.keys(), ...rightMap.keys()])].sort();

  const changes = [];
  for (const name of allNames) {
    const a = leftMap.get(name);
    const b = rightMap.get(name);
    if (a && !b) {
      changes.push({ severity: 'BREAKING', target: name, detail: `${a.kind} "${name}" was removed.` });
      continue;
    }
    if (!a && b) {
      changes.push({ severity: 'SAFE', target: name, detail: `${b.kind} "${name}" was added.` });
      continue;
    }
    if (a.kind !== b.kind) {
      changes.push({ severity: 'BREAKING', target: name, detail: `Kind changed from ${a.kind} to ${b.kind}.` });
    }
    const aFields = new Map(a.fields.map((f) => [f.name, f]));
    const bFields = new Map(b.fields.map((f) => [f.name, f]));
    for (const [fn, af] of aFields.entries()) {
      const bf = bFields.get(fn);
      if (!bf) {
        changes.push({ severity: 'BREAKING', target: `${name}.${fn}`, detail: `Field "${fn}" was removed.` });
      } else {
        if (af.type !== bf.type) {
          changes.push({ severity: 'BREAKING', target: `${name}.${fn}`, detail: `Return type changed from ${af.type} to ${bf.type}.` });
        }
        const aArgs = new Map(af.args.map((x) => [x.name, x]));
        for (const ba of bf.args) {
          if (!aArgs.has(ba.name) && ba.typeInfo.nonNull && !ba.defaultValue) {
            changes.push({ severity: 'BREAKING', target: `${name}.${fn}(${ba.name})`, detail: `Required argument "${ba.name}: ${ba.type}" was added.` });
          }
        }
      }
    }
    for (const [fn, bf] of bFields.entries()) {
      if (!aFields.has(fn)) {
        const isBreakingInput = b.kind === 'input' && bf.typeInfo.nonNull && !bf.defaultValue;
        changes.push({
          severity: isBreakingInput ? 'BREAKING' : 'SAFE',
          target: `${name}.${fn}`,
          detail: `Field "${fn}: ${bf.type}" was added.`,
        });
      }
    }
  }

  const breakingCount = changes.filter((c) => c.severity === 'BREAKING').length;
  const lines = [
    '# GraphQL Schema Breaking-Change Diff',
    '',
    `- Baseline: \`${leftName}\` (${leftParsed.stats.typeCount} definitions)`,
    `- Target: \`${rightName}\` (${rightParsed.stats.typeCount} definitions)`,
    `- Summary: **${breakingCount} breaking** change(s), ${changes.length - breakingCount} non-breaking change(s)`,
    '',
  ];
  if (!changes.length) {
    lines.push('No structural differences detected between the two GraphQL schemas.');
  } else {
    lines.push('| Severity | Target | Change |');
    lines.push('| --- | --- | --- |');
    for (const c of changes) {
      lines.push(`| ${c.severity} | \`${c.target}\` | ${c.detail.replace(/\|/g, '\\|')} |`);
    }
  }
  return lines.join('\n') + '\n';
}

function buildDocsMarkdown(parsed, fileName) {
  const lines = [
    `# GraphQL API Schema Documentation (${fileName})`,
    '',
    '## Entity Relationship Diagram',
    '',
    '```mermaid',
    'erDiagram',
  ];
  const seenEdges = new Set();
  for (const r of parsed.relations) {
    const key = `${r.from}|${r.to}|${r.field}`;
    if (seenEdges.has(key)) continue;
    seenEdges.add(key);
    const arrow = r.cardinality === '1:N' ? '||--o{' : '||--o|';
    lines.push(`  ${r.from} ${arrow} ${r.to} : "${r.field}"`);
  }
  lines.push('```', '', '## Definitions', '');
  lines.push('| # | Kind | Name | Fields / Values | Deprecations | Status |');
  lines.push('| ---: | --- | --- | ---: | ---: | --- |');
  for (const t of parsed.types) {
    lines.push(`| ${t.index} | ${t.kind} | \`${t.name}\` | ${t.fieldCount} | ${t.deprecatedCount} | ${t.status.toUpperCase()} |`);
  }
  return lines.join('\n') + '\n';
}

function csvCell(v) {
  const s = String(v == null ? '' : v);
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

function buildDocsCsv(parsed) {
  const header = ['type', 'kind', 'field', 'returnType', 'args', 'deprecated', 'description'];
  const rows = [];
  for (const t of parsed.types) {
    if (t.fields.length) {
      for (const f of t.fields) {
        rows.push([
          t.name,
          t.kind,
          f.name,
          f.type,
          f.args.map((a) => `${a.name}: ${a.type}`).join('; '),
          f.deprecated ? 'true' : 'false',
          f.description || '',
        ].map(csvCell).join(','));
      }
    } else {
      rows.push([t.name, t.kind, '', '', '', 'false', t.description || ''].map(csvCell).join(','));
    }
  }
  return [header.join(','), ...rows].join('\n') + '\n';
}

module.exports = {
  parseGraphqlSchema,
  buildAuditMarkdown,
  buildDiffMarkdown,
  buildDocsMarkdown,
  buildDocsCsv,
};
