# Contributing

Keep the framework small, portable, and understandable. The Python CLI uses the standard library and must run on Python 3.9+ on Linux, macOS, and Windows. Invoke programs with argument arrays, preserve UTF-8 text, reject unsafe names, and never overwrite an existing destination or reinitialize an existing Git repository.

The recommended editor experience is VS Code with the Gatex companion extension and LaTeX Workshop. Gatex presents a compact writing sidebar, creates projects from bundled starters, builds with Tectonic, and arranges source beside the PDF; keep PDF rendering and SyncTeX in LaTeX Workshop and Git operations in VS Code's Source Control. Gatex sets LaTeX Workshop's defaults so it never builds on its own. Tectonic is the only build engine: keep the CLI and extension dependent on it alone. Normal PDF builds must work offline after setup.

Routine writing must work through visible, labeled controls without keyboard shortcuts or Command Palette knowledge. Keep the sidebar minimal: a control belongs there only if most authors need it while writing. Hold build errors until the author pauses typing, but never hide them. Preserve keyboard accessibility and native VS Code theme colors in the sidebar. Avoid global editor changes that affect unrelated work.

Templates live in `templates/paper`, `templates/notes`, and `templates/common`; translated strings live in `templates/locales`. Generated projects carry their source, helper, editor settings, and README. They must remain usable after moving them or deleting the framework checkout. Update the top-level README and `templates/common/README.md` together when the workflow changes. See [localization](docs/localization.md) before adding a language.

For changes affecting creation or builds, check both paper and notes, the English starter, paths with spaces and accents, existing-destination rejection, Git initialization and parent-repository handling, and useful failing exits. Compile affected templates with Tectonic and confirm output stays in `build/`. Check that the PDF preview refreshes and normal build artifacts do not appear in Git. State any unavailable platforms or tools in your validation notes rather than claiming unperformed checks.

Run the nine CLI integration tests from the framework root:

```sh
python3 -m unittest discover -s tests -v
```

On Windows, use `py -3` in place of `python3`. These tests cover creation, portability, Git defaults, and failure handling without requiring TeX. With Tectonic installed, run `python3 tests/check_tex.py` for real builds of the English paper and notes templates, including changed PDFs, invalid source, and recovery. These checks do not replace checking the editor interface.

## Gatex extension package

The companion extension lives in `vscode-extension/` and targets VS Code 1.96+. Its only runtime dependencies are those of live editing (`vscode-extension/live/`): Yjs, y-protocols, lib0, ws and `@achingbrain/nat-port-mapper`, bundled into `out/live.js` with their licenses in `out/THIRD-PARTY-NOTICES.txt`. The editor sync in `live/vendor/` is copied from Eclipse Open Collaboration Tools; see its README before changing it. Live editing must never require a server: hosts listen on their own computer and guests connect to them. Node.js 22+ and npm are needed for development and packaging. From the framework root, the same commands work in common Linux, macOS, and Windows shells:

```sh
npm ci --prefix vscode-extension
npm run package --prefix vscode-extension
```

The first command downloads dependencies from the lockfile, including the pinned `@vscode/vsce` packaging tool. `npm run build --prefix vscode-extension` bundles live editing for a development host; `npm test --prefix vscode-extension` runs its tests over real local connections. Packaging bundles live editing, copies the canonical Python creator, templates, and supporting documentation into the VSIX, then writes `dist/gatex-0.1.3.vsix`; it does not publish the extension. The identifier `gatex-local.gatex` describes a local package, and no Marketplace publisher account or listing has been set up. Keep release versions in the extension manifest and documentation consistent. Inspect the package contents so it excludes tests, development dependencies, TeX installations, and machine-specific files.

Install the VSIX through **Extensions → … → Install from VSIX…**, then click **Reload** if prompted or close and reopen the window. Confirm LaTeX Workshop is installed alongside it. Generated projects do not include the VSIX. The manual LaTeX Workshop and CLI workflows must continue working without Gatex.

For editor changes, verify the Gatex sidebar's **New paper** button for both templates, cancellation, existing destinations, independent Git history, and deliberate parent-repository use. Check the project dropdown and Build PDF with the mouse and keyboard. Verify opening a project, a plain folder with one `\documentclass` file, a `.tex` fragment (Build PDF explains), an initially missing PDF, closing the preview and reopening it with Build PDF, choosing among multiple projects, errors held while typing and shown after 3 seconds, recovery, and double-click PDF-to-source navigation. Confirm source remains on the left and PDF on the right. CLI and SyncTeX command-line checks support these checks but do not establish GUI behavior. For live editing, host from one window and join from another (on one computer, the invite's `127.0.0.1` address works): check typing in the same paragraph from both sides, cursors, new, deleted and figure files, stopping and rejoining after offline edits, and the empty-folder rule. Record any editor checks left for the user.

Tectonic is the only build engine and rebuilds each document in full, so there is no incremental cache to keep. Do not add `latexmk`, Biber, or other TeX engines back without a documented need. Do not add cleanup to the ordinary build path. Do not promise instant compilation for arbitrary documents. Keep Gatex a small companion to established editor features. Avoid mandatory Git hooks, automatic commits, online build dependencies, or unrelated hosting integrations.
