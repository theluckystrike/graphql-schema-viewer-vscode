'use strict';
// Pro tools for GraphQL Schema & ERD Viewer:
//   1. auditSchema: Offline Markdown schema health and breaking-risk audit across one file or a folder.
//   2. diffSchemas: Two-file GraphQL SDL breaking-change comparator in Markdown.
//   3. exportDocs: Non-destructive Markdown API docs (with Mermaid ERD) + CSV field inventory export.
const vscode = require('vscode');
const fs = require('fs');
const path = require('path');
const {
  parseGraphqlSchema,
  buildAuditMarkdown,
  buildDiffMarkdown,
  buildDocsMarkdown,
  buildDocsCsv,
} = require('./graphql');

const GQL_FILE_RE = /\.(graphql|gql|graphqls)$/i;
const GQL_FILTERS = { 'GraphQL Schema SDL': ['graphql', 'gql', 'graphqls'] };

function uniquePath(targetPath) {
  if (!fs.existsSync(targetPath)) return targetPath;
  const dir = path.dirname(targetPath);
  const ext = path.extname(targetPath);
  const base = path.basename(targetPath, ext);
  for (let i = 1; i < 10000; i += 1) {
    const cand = path.join(dir, `${base}-${i}${ext}`);
    if (!fs.existsSync(cand)) return cand;
  }
  return path.join(dir, `${base}-${Date.now()}${ext}`);
}

async function resolveTargetUri(uri, provider, openLabel = 'Select GraphQL schema file') {
  if (uri && uri.scheme) return uri;
  if (provider && provider.active && provider.active.uri) return provider.active.uri;
  const ed = vscode.window.activeTextEditor;
  if (ed && ed.document && GQL_FILE_RE.test(path.basename(ed.document.uri.fsPath || ed.document.uri.path))) {
    return ed.document.uri;
  }
  const picked = await vscode.window.showOpenDialog({
    canSelectMany: false,
    filters: GQL_FILTERS,
    openLabel,
  });
  return picked && picked[0] ? picked[0] : null;
}

function listGqlFilesInDir(dirPath, maxDepth = 4) {
  const out = [];
  function walk(dir, depth) {
    if (depth > maxDepth) return;
    let entries;
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch (e) { return; }
    for (const e of entries) {
      if (e.name === 'node_modules' || e.name === '.git') continue;
      const full = path.join(dir, e.name);
      if (e.isFile() && GQL_FILE_RE.test(e.name)) out.push(full);
      else if (e.isDirectory() && depth < maxDepth) walk(full, depth + 1);
    }
  }
  walk(dirPath, 0);
  return out.sort();
}

function createTools({ provider, pro, reach }) {
  async function auditSchema(uri, opts = {}) {
    if (!(await pro.allowed('auditSchema', opts))) return undefined;
    const target = await resolveTargetUri(uri, provider);
    if (!target) return undefined;

    const targetPath = target.fsPath;
    const isDir = target.scheme === 'file' && fs.existsSync(targetPath) && fs.statSync(targetPath).isDirectory();
    const files = isDir ? listGqlFilesInDir(targetPath) : [targetPath];
    if (!files.length) {
      vscode.window.showInformationMessage('No GraphQL schema files were found in this folder.');
      return undefined;
    }

    const entries = [];
    for (const f of files) {
      const buf = f === targetPath && target.scheme !== 'file'
        ? Buffer.from(await vscode.workspace.fs.readFile(target))
        : fs.readFileSync(f);
      entries.push({ fileName: path.basename(f), parsed: parseGraphqlSchema(buf, path.basename(f)) });
    }
    const md = buildAuditMarkdown(entries);
    const doc = await vscode.workspace.openTextDocument({ content: md, language: 'markdown' });
    await vscode.window.showTextDocument(doc, { preview: false });
    await pro.produced('auditSchema');
    if (reach) reach.refresh();
    return { files: files.length, markdown: md };
  }

  async function diffSchemas(uri, opts = {}) {
    if (!(await pro.allowed('diffSchemas', opts))) return undefined;
    const left = await resolveTargetUri(uri, provider, 'Select baseline GraphQL schema');
    if (!left) return undefined;

    let right = opts.compareUri || null;
    if (!right) {
      const picked = await vscode.window.showOpenDialog({
        canSelectMany: false,
        filters: GQL_FILTERS,
        openLabel: 'Select second GraphQL schema to compare',
      });
      right = picked && picked[0] ? picked[0] : null;
    }
    if (!right) return undefined;

    const leftBuf = Buffer.from(await vscode.workspace.fs.readFile(left));
    const rightBuf = Buffer.from(await vscode.workspace.fs.readFile(right));
    const leftName = path.basename(left.fsPath || left.path);
    const rightName = path.basename(right.fsPath || right.path);
    const md = buildDiffMarkdown(
      leftName,
      parseGraphqlSchema(leftBuf, leftName),
      rightName,
      parseGraphqlSchema(rightBuf, rightName),
    );
    const doc = await vscode.workspace.openTextDocument({ content: md, language: 'markdown' });
    await vscode.window.showTextDocument(doc, { preview: false });
    await pro.produced('diffSchemas');
    if (reach) reach.refresh();
    return { markdown: md };
  }

  async function exportDocs(uri, opts = {}) {
    if (!(await pro.allowed('exportDocs', opts))) return undefined;
    const target = await resolveTargetUri(uri, provider);
    if (!target) return undefined;

    const targetPath = target.fsPath;
    const bytes = await vscode.workspace.fs.readFile(target);
    const baseName = path.basename(targetPath);
    const parsed = parseGraphqlSchema(Buffer.from(bytes), baseName);
    const stemRaw = baseName.replace(GQL_FILE_RE, '') || 'schema';
    const defaultOut = uniquePath(path.join(path.dirname(targetPath), `${stemRaw}.docs.md`));
    const saveUri = opts.outPath
      ? vscode.Uri.file(uniquePath(opts.outPath))
      : await vscode.window.showSaveDialog({
        defaultUri: vscode.Uri.file(defaultOut),
        filters: { 'Markdown API Documentation': ['md'] },
        saveLabel: 'Save GraphQL API documentation',
      });
    if (!saveUri) return undefined;

    const mdPath = uniquePath(saveUri.fsPath);
    const dir = path.dirname(mdPath);
    const stem = path.basename(mdPath, '.md').replace(/\.docs$/i, '');
    const csvPath = uniquePath(path.join(dir, `${stem}.fields.csv`));

    fs.writeFileSync(mdPath, buildDocsMarkdown(parsed, baseName), 'utf8');
    fs.writeFileSync(csvPath, buildDocsCsv(parsed), 'utf8');

    const doc = await vscode.workspace.openTextDocument(vscode.Uri.file(mdPath));
    await vscode.window.showTextDocument(doc, { preview: false });
    await pro.produced('exportDocs');
    if (reach) reach.refresh();
    return { files: [mdPath, csvPath], types: parsed.stats.typeCount };
  }

  return { auditSchema, diffSchemas, exportDocs };
}

module.exports = { createTools, uniquePath, listGqlFilesInDir };
