# Troubleshooting

## Missing tools when opening a project

Gatex needs Tectonic on `PATH` to build PDFs. Install it from [tectonic-typesetting.github.io](https://tectonic-typesetting.github.io/), restart VS Code, then click **Check setup again**.

Gatex checks the tools before its own initial and manual build requests. **Build PDF** stays disabled until setup is ready, while **Show PDF** can display existing output. Missing tools prevent TeX from starting, so there is no new compilation log. Complete setup before using automatic builds or direct LaTeX Workshop build actions.

## The Gatex sidebar is missing

Gatex 0.1.3 is a local extension package, `dist/gatex-0.1.3.vsix` in the framework checkout. It is not published on the Marketplace or bundled into generated projects. Click **Extensions → … → Install from VSIX…** and select the package. Click **Reload** if prompted, or close and reopen the window. Check that Gatex (`gatex-local.gatex`) and LaTeX Workshop are both installed.

Click the **Gatex document icon** in the left activity bar. If it was hidden manually, right-click the activity bar and enable **Gatex**. Gatex requires VS Code 1.96+ and a trusted workspace. Open the whole project folder, rather than a single `.tex` file. Preview actions require a project containing `project.yml`. Use the project dropdown when a folder contains several documents; Gatex uses the root document recorded in that project's configuration.

## A file is missing from Writing Files

The default **Writing Files** view hides helper scripts and setup files. Expand **Advanced** and click **Show setup files** to reveal them; **Hide setup files** returns to the focused view. Generated output stays hidden even in this mode. **Build output** opens the compiler log; VS Code's Explorer shows the complete folder. These controls change the view without changing files on disk or Git tracking. **Project settings** opens `project.yml` directly.

## Creating a project fails

The sidebar's **New project** button includes English paper and notes templates. It needs Python 3.9+ and Git available where the extension runs. Install them and restart VS Code if its `PATH` has changed. The CLI remains available from a framework checkout as `python3 scripts/lwf.py create` (`py -3 scripts/lwf.py create` on Windows).

Choose a new destination folder name: Gatex never overwrites an existing folder. For independent Git history, choose a parent outside an existing repository. If you deliberately want an existing repository to track the new document, choose the picker's parent-repository option; it uses the creator's `--no-git` mode.

## The preview is missing or stale

Click **Show PDF** in the Gatex sidebar to arrange source on the left and PDF on the right. It starts a build when the PDF is missing; **Build PDF** requests another build. Without Gatex, open `paper.tex` or `notes.tex`, run **LaTeX Workshop: Build LaTeX project**, then **LaTeX Workshop: View LaTeX PDF file**. Click **Advanced → Build output** and inspect the VS Code Problems panel when setup or compilation fails. The existing PDF may show the last successful build until errors are fixed.

Open the generated project as the workspace folder so its `.vscode/settings.json` applies. Auto Save is configured for 800 ms after an editing pause. Automatic builds react to saved dependency changes; the build interval is zero because LaTeX Workshop drops changes inside a nonzero interval instead of scheduling a later build. The extension runs builds sequentially and keeps the latest pending request. TeX still needs time to compile. Save manually if you have disabled Auto Save. Changing `project.yml` requires a manual build. If you correct an error while a previous build is still failing, click **Build PDF** again: the extension clears pending requests when a build fails.

For a section not recognized as part of the paper, check its `% !TeX root = ../paper.tex` comment (or `../notes.tex`) and keep `latex-workshop.latex.build.enableMagicComments` enabled. Ensure the root includes the section with `\input` or `\include`. Avoid adding `% !TeX program` comments unless you intend to replace the configured build recipe. If automatic preview opening was disabled, click **Show PDF**, or restore `gatex.autoOpenPreview` in settings. See LaTeX Workshop's [build](https://github.com/James-Yu/LaTeX-Workshop/wiki/Compile) and [preview](https://github.com/James-Yu/LaTeX-Workshop/wiki/View) documentation for additional controls.

## The preview reopens when I close it

Gatex restores a closed PDF by default while its writing workspace is active. Expand **Advanced** and pause the preview before closing its tab. You can also set `gatex.keepPreviewOpen` to `false`: a manually closed PDF then stays closed until an explicit open, a project switch, or a window restart. `gatex.autoOpenPreview` controls automatic opening at startup and when switching projects. Click **Show PDF** whenever you want the writing view again; it also resumes paused preview behavior.

## Clicking the PDF does not open the source

Use **double-click** in LaTeX Workshop's internal PDF tab. The framework sets `latex-workshop.view.pdf.internal.synctex.keybinding` to `double-click`; a single click retains ordinary PDF selection and links. LaTeX Workshop also supports `ctrl-click` (Cmd-click on macOS), but no unmodified single-click setting. Close and reopen an existing PDF tab after changing the gesture setting.

Build successfully with the helper, which runs Tectonic with `--synctex`, and keep `build/<document>.synctex.gz` beside the PDF. Rebuild after moving a project so its SyncTeX paths refer to the new location. The PDF viewed in a separate system viewer does not use these settings. SyncTeX locates a nearby source line, so generated text, macros, and citations can map to their containing command rather than an exact word. See the [LaTeX Workshop SyncTeX guide](https://github.com/James-Yu/LaTeX-Workshop/wiki/View#synctex).

## Builds feel slow

Tectonic recompiles the whole document on each build, so builds take about the same time whether or not `build/` exists. The first build may download packages. Large raster images, complex diagrams, and large documents cost the most time. Increase `files.autoSaveDelay` to compile less often while typing. To pause automatic compilation, set `latex-workshop.latex.autoBuild.run` to `never` and use manual builds; restore `onFileChange` afterward. The extension's **Save without Building** command cannot suppress a build when the build interval is zero. No fixed compile-time guarantee applies to arbitrary documents.

## Tectonic is missing

Install [Tectonic](https://tectonic-typesetting.github.io/) and add it to `PATH`. On Windows, reopen the terminal after changing `PATH`; use `py -3` if `python3` is unavailable.

The build script never installs tools or fetches packages beyond what Tectonic needs for a document. Tectonic caches downloaded packages, so later builds can run offline.

For VS Code builds on Windows, the supplied LaTeX Workshop recipe expects `python3`. If only the Windows `py` launcher is installed, edit `.vscode/settings.json`: change the `lwf` tool's `command` from `python3` to `py`, and insert `-3` as the first item in its `args` array. The supplied VS Code terminal task already has a Windows launcher override.

## A package, class, or font is missing

Click **Advanced → Build output**, then read the first error in `build/<document>.log` if needed. The build command reports that location and prints an error summary. A `.sty` or `.cls` error normally means Tectonic could not find the package; check the package name and its availability in Tectonic's package index.

Tectonic is XeTeX-based, so `fontspec` works for system fonts. The starter templates use Latin Modern fonts, which need no installation. Other scripts may require additional language packages and fonts.

The helper does not run `latexmk`, and Tectonic does not run external programs during a build. A custom `.latexmkrc` has no effect on the framework build.

## Citations or cross-references are unresolved

The helper uses Tectonic, which runs the BibTeX passes it needs. Check that citation keys match `references.bib`, and that each citation's entry type and required fields are present. Inspect `build/<document>.log` and the `.blg` file if BibTeX reports a problem. The helper does not run Biber, so projects that need biblatex with Biber are not supported.

## Git creation or commits fail

Creation initializes Git by default and needs Git available in the environment running the creator. Use a destination outside an existing repository for independent history. For a document inside an existing repository, pass `--no-git`; the parent repository tracks it. Existing destinations are never overwritten. After moving an uninitialized project outside another repository, run `python3 scripts/lwf.py init-git` from its root.

For **Author identity unknown**, set your own local identity inside the project:

```sh
git config user.name "Your Name"
git config user.email "you@example.com"
```

Click **Review changes** in Gatex to open VS Code's Source Control panel. It shows untracked files before the first commit. Stage the intended files, enter a commit message, then commit. If a repository is not detected, open the folder containing its `.git` and refresh Source Control. `git status` in the terminal provides the underlying Git error if one remains.

Normal builds are ignored. If a PDF or auxiliary file was already committed, `.gitignore` will not stop tracking it; use `git rm --cached` on that specific file if you intend to retain the local file but remove it from future repository snapshots. Avoid broad removal commands.

## Live editing cannot connect

The co-author's Gatex keeps retrying and shows **Cannot reach** while it cannot connect. Check, in order:

- The host still has live editing on, and the co-author pasted the latest invite. Stopping and starting again creates a new invite.
- On macOS the first time, the host allowed incoming connections when the system firewall asked about **Code Helper**. If it was denied, allow it in **System Settings → Network → Firewall → Options**. On Windows, allow VS Code through the firewall for private networks.
- The two computers can reach each other. Authors on the same network always can. Across networks, the host's router must forward the port: the sidebar says **Only your local network can reach you** when it did not. Let an author whose network allows it host instead, forward `gatex.live.port` (default 47100, TCP) on the host's router by hand, or connect both computers through a VPN you already share.

Gatex runs no relay or server of its own, so there is no fallback when the two computers cannot reach each other. Work continues on each copy and merges once a session connects.

## Live editing refuses a folder

The first join must go into an empty folder, because two copies merge only when they share live editing history. A copy received by email or another tool would duplicate text. Choose a new empty folder; Gatex copies the project from the host. If a folder holds a different live project, Gatex says so; join that invite into an empty folder too.

## Paths, names, and configuration

Quote paths containing spaces in your shell. Generated projects support spaces and non-ASCII paths; subprocess commands use argument arrays. Project names must be valid portable folder names, and creation rejects an existing destination. Keep the project configuration, hidden folders, source, and copied `scripts/` together when moving the project.

**Advanced → Project settings** opens `project.yml`, which supports flat scalar fields only: `name`, `type`, `language`, and `source`. Use a root-level `.tex` source filename. Older projects may still contain an `engine` line; Gatex ignores it. Editing `language` alone does not rewrite the document; update Babel and the text in the source as well.
