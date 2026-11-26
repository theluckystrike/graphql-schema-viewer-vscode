'use strict';
const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const {
  parseGraphqlSchema,
  buildAuditMarkdown,
  buildDiffMarkdown,
  buildDocsMarkdown,
  buildDocsCsv,
} = require('../src/graphql');
const { GqlViewModel } = require('../src/view');
const { editorHtml, csp } = require('../src/html');

describe('GraphQL SDL parser, ERD relations and schema lint', () => {
  it('parses types, operations, ERD relations, deprecations and lint findings', () => {
    const sdl = `
      directive @auth on FIELD_DEFINITION
      """Customer."""
      type User {
        id: ID
        name: String!
        oldName: String @deprecated
        orders: [Order!]!
      }
      type Order {
        id: ID!
      }
      type UnusedType {
        flag: Boolean
      }
      type Query {
        user(id: ID!): User @auth
      }
    `;
    const parsed = parseGraphqlSchema(sdl, 'api.graphql');
    assert.equal(parsed.stats.typeCount, 5);
    assert.equal(parsed.stats.operationCount, 1);
    assert.ok(parsed.relations.some((r) => r.from === 'User' && r.to === 'Order' && r.cardinality === '1:N'));
    assert.ok(parsed.deprecations.some((d) => d.target === 'User.oldName'));
    assert.ok(parsed.findings.some((f) => f.category === 'Nullability' && f.typeName === 'User'));
    assert.ok(parsed.findings.some((f) => f.category === 'Unused Type' && f.typeName === 'UnusedType'));
    assert.ok(parsed.findings.some((f) => f.category === 'Deprecation' && f.typeName === 'User'));
    assert.ok(parsed.findings.some((f) => f.category === 'Documentation' && f.typeName === 'Order'));
  });

  it('parses the bundled sample schema.graphql cleanly', () => {
    const buf = fs.readFileSync(path.join(__dirname, '..', 'samples', 'schema.graphql'));
    const parsed = parseGraphqlSchema(buf, 'schema.graphql');
    assert.ok(parsed.stats.typeCount >= 10);
    assert.equal(parsed.stats.operationCount, 5);
    assert.ok(parsed.stats.relationCount >= 6);
    assert.ok(parsed.stats.deprecationCount >= 2);
    assert.ok(parsed.stats.warningCount >= 3);
  });

  it('builds audit, breaking-change diff, Mermaid ERD docs and CSV outputs', () => {
    const a = parseGraphqlSchema('type User { id: ID! email: String! }\ntype Query { user(id: ID!): User }\n', 'v1.graphql');
    const b = parseGraphqlSchema('type User { id: ID! email: Int! }\ntype Query { user(id: ID!, tenant: String!): User }\n', 'v2.graphql');
    const audit = buildAuditMarkdown([{ fileName: 'v1.graphql', parsed: a }]);
    assert.ok(audit.includes('# GraphQL Schema Health & Breaking-Risk Audit'));
    const diff = buildDiffMarkdown('v1.graphql', a, 'v2.graphql', b);
    assert.ok(diff.includes('| BREAKING | `User.email` |'));
    assert.ok(diff.includes('| BREAKING | `Query.user(tenant)` |'));
    const docs = buildDocsMarkdown(a, 'v1.graphql');
    assert.ok(docs.includes('```mermaid'));
    assert.ok(docs.includes('erDiagram'));
    const csv = buildDocsCsv(a);
    assert.ok(csv.includes('type,kind,field,returnType'));
  });
});

describe('GqlViewModel and HTML CSP', () => {
  it('filters definitions and returns detail payload', () => {
    const parsed = parseGraphqlSchema('type User { id: ID! }\nenum Status { OPEN CLOSED }\n', 'schema.graphql');
    const vm = new GqlViewModel(parsed, 'schema.graphql', 120);
    assert.equal(vm.totalCount(), 2);
    assert.equal(vm.setFilter({ text: 'enum' }), 1);
    assert.equal(vm.rows(0, 10).length, 1);
    assert.equal(vm.detail(2).name, 'Status');
  });

  it('renders strict CSP without unsafe-inline', () => {
    const policy = csp('vscode-webview://x', 'nonce123');
    assert.ok(policy.includes("default-src 'none'"));
    assert.ok(!policy.includes('unsafe-inline'));
    const html = editorHtml({ cspSource: 'vscode-webview://x', script: 'viewer.js', styleUri: 'viewer.css', title: 'schema.graphql', nonce: 'nonce123' });
    assert.ok(html.includes('nonce="nonce123"'));
  });
});
