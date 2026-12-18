# Vendored: open-collaboration-yjs (text sync)

`yjs-text-sync.js` and `text-diff.js` are compiled, unmodified, from
`packages/open-collaboration-yjs/src/` of
[Eclipse Open Collaboration Tools](https://github.com/eclipse-oct/open-collaboration-tools)
at commit `81ab765b26ac17428a8130e281281b31cf189ff6` (MIT, see LICENSE). TypeScript types were stripped with `tsc`; comments are kept.

They keep an editor buffer in step with a shared `Y.Text`. They rely on VS Code rejecting a
`WorkspaceEdit` whose document changed after the edit was created.

Replace this copy with the `open-collaboration-yjs` npm package once a release (0.4.0 or later)
exports `YjsTextDocumentSync`.
