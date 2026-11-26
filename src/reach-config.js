'use strict';
module.exports = {
  prefix: 'zovoGql',
  triesKey: 'zovoGql.proTrial',
  slot: '#protools',
  tools: [
    { id: 'auditSchema', title: 'Audit GraphQL schema health and risks', command: 'zovoGql.auditSchema' },
    { id: 'diffSchemas', title: 'Compare two GraphQL schemas for breaking changes', command: 'zovoGql.diffSchemas' },
    { id: 'exportDocs', title: 'Export GraphQL API docs to Markdown and CSV', command: 'zovoGql.exportDocs' },
  ],
};
