# GraphQL Schema & ERD Viewer for VS Code

Open GraphQL SDL schema files in the editor without a running GraphQL server or introspection endpoint. Growing `.graphql` schemas mix `Query`, `Mutation`, `Subscription`, object types, interfaces, inputs, enums, unions and custom directives across hundreds of lines where unused types, nullable `ID` fields and undocumented deprecations are easy to miss. This extension parses GraphQL SDL locally in plain JavaScript with no server connection and no cloud upload.

![GraphQL Schema & ERD Viewer showing types, operations, ERD relationships, directives and schema lint checks](images/screenshot.png)

## What it opens

- GraphQL SDL schema files (`*.graphql`, `*.gql`, `*.graphqls`).
- Any open schema file via the Command Palette or Explorer context menu (Open in GraphQL Schema & ERD Viewer).
- Nothing to install, no GraphQL endpoint needed, nothing uploaded.

## The free part

- Type and operation explorer: lists every `type`, `interface`, `input`, `enum`, `union`, `scalar` and `directive` definition with field counts, implemented interfaces, deprecation counts and check status.
- Visual type-relationship table (ERD): maps object, interface and union references across types with cardinality (`1:1`, `1:N`, nullable vs non-null).
- Directive and deprecated-field list: collects every `@deprecated` field and custom directive usage in one table.
- Offline schema lint: flags unused types, missing descriptions, nullable `id: ID` fields and `@deprecated` annotations without a reason.
- Search and filter: filter types by name, kind, field name or lint status offline.

## The Pro tools, with 1 free try

Pro adds the audit, breaking-change diff and documentation export steps: generate a Markdown schema health and breaking-risk audit report across one SDL file or a folder, compare two `.graphql` schema files for breaking changes (removed types, removed fields, changed return types or added required arguments) in Markdown, or export offline Markdown API docs (with a Mermaid ERD) and a CSV field inventory locally. Your first try of each Pro tool is free. Zovo Pro is USD 19 once, and the team licence is USD 59.

## Why not plain SDL text

Reading raw SDL makes it hard to trace which types connect to `Order` or `User`, spot an unused `input` left behind after a refactor, or catch a nullable `ID` before it ships. A local viewer puts the type table, relationship ERD, directives and lint checks on one screen without spinning up a server.

## More tools by Zovo

See full docs and install options at [vscode.zovo.one/extensions/zovo-graphql-schema-viewer/](https://vscode.zovo.one/extensions/zovo-graphql-schema-viewer/), browse all Zovo VS Code extensions at [vscode.zovo.one](https://vscode.zovo.one/), or explore [Zovo Pro](https://vscode.zovo.one/pro/).
