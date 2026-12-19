# Inkwell

A focused LaTeX writing environment for VS Code. Edit ordinary `.tex` and `.bib` files and keep the compiled PDF beside the source.

Inkwell keeps documents local. It provides no online editor, build service, or server; optional live editing connects co-authors' computers directly. The starter files use the standard `article` class and can be adapted to a publisher's class and submission requirements.

## Get started

Install VS Code 1.96+ and [Tectonic](https://tectonic-typesetting.github.io/) (about 20 MB; it downloads only the TeX packages a document uses). Python 3.9+ is needed only to create projects from templates. Install the Inkwell VSIX from `dist/inkwell-0.1.3.vsix` through **Extensions → … → Install from VSIX…**. Inkwell needs no other extension: it builds with Tectonic and shows the PDF in its own tab. If LaTeX Workshop is installed, uninstall or disable it for writing projects, or it will also build on save.

1. Open a trusted folder in VS Code and click the Inkwell document icon.
2. Click **New paper**, choose **Research paper**, **Homework**, or **Application**, name the project, and choose where to save it. Or open any folder that has a `.tex` file starting with `\documentclass`.
3. Open the folder. The source and the PDF open side by side.

Tectonic downloads packages the first time a document needs them and caches them, so later builds can run offline.

## Edit and build

Inkwell saves after a short pause and rebuilds the PDF whenever a source, bibliography or figure changes. When the text has an error, Inkwell waits until you have stopped typing for 3 seconds before underlining it, so half-typed commands are not flagged. Click **Build PDF** to build now and reopen a closed PDF. In a project with several documents, Build PDF and the PDF tab follow the file you are editing: a section file builds its root (named by its `% !TeX root` line), and each document gets its own PDF in `build/`. Double-click PDF text to jump to its source.

Inkwell finds the document to build from `project.yml` when there is one; otherwise from a `% !TeX root = …` comment, the open file's own `\documentclass`, or the one document beside a section file. The PDF and logs go to `build/` next to it.

## Write together

Co-authors can edit one project at the same time, with no server and no account. Every author keeps a complete copy.

1. One author opens the project and clicks **Write together** in the Inkwell sidebar. Inkwell copies an invite to the clipboard. Send it privately, for example in a chat.
2. Each co-author opens an empty folder, clicks **Join a co-author**, pastes the invite and, the first time, chooses an empty folder. Inkwell copies the project from the host into it. Later sessions reuse that folder.

Edits, new and deleted files, and figures reach every copy within a moment, and co-authors' cursors show with their names. Each author builds their own PDF. Anyone can host the next session. Edits made while apart, including in other editors, merge when the authors connect again.

The host's computer accepts connections only while live editing is on. The invite holds the host's addresses and a one-time secret; the connection is encrypted with keys derived from that secret. Anyone with the invite can edit until the host clicks **Stop**. Co-authors on the same network connect directly. For co-authors elsewhere, Inkwell asks the host's router to forward a port (UPnP). Many home routers allow this; most campus and office networks do not. See [troubleshooting](docs/troubleshooting.md#live-editing-cannot-connect) when a co-author cannot connect.

VS Code's undo can revert a co-author's recent change in the same file. A renamed file travels as a deleted file plus a new one. When two authors replace the same figure at once, one version wins. The shared history lives in `.inkwell/`, which Git ignores.

## Starter templates

| Template | Structure |
| --- | --- |
| Research paper | Blank title, author, abstract, introduction, conclusion, and bibliography |
| Homework | Title, name, and numbered problem sections |
| Application | Title, author, statement, background, and bibliography |

The English starters contain no sample prose or bibliography entries. Add your own content and citation records. The starters build with Tectonic, which reads UTF-8 source directly; add `fontspec` when your document needs system fonts.

## Create from a terminal

From a framework checkout, create a standalone project with Python 3.9+ and Git:

```sh
python3 scripts/lwf.py create paper --name "My Paper" --output "../My Paper"
python3 scripts/lwf.py create homework --name "Problem Set 1" --output "../Problem Set 1"
```

On Windows, use `py -3` in place of `python3`. Inkwell creates a new folder, copies the complete template and build helper, and initializes Git on `main` without making a commit. Existing destinations are never overwritten. Use `--no-git` when you deliberately want a project inside an existing repository.

Build inside the project folder with:

```sh
python3 scripts/lwf.py build
```

The build helper runs Tectonic, which must be on `PATH`. It keeps intermediate files in `build/` for reuse. It reports compiler errors and leaves the last successful PDF in place.

## Project files

```text
my-project/
├── .vscode/             # editor, build, and preview settings
├── paper.tex            # homework.tex or application.tex in those projects
├── references.bib       # add citation records here
├── sections/            # editable document sections
├── figures/
├── scripts/lwf.py       # standalone build helper
├── project.yml          # project name, type, language, and source
└── .inkwell/              # live editing history, once used; ignored by Git
```

Sources and Git history remain in the project folder. Generated output is ignored by Git. The folder is ordinary LaTeX: `tectonic paper.tex` builds it without Inkwell.

See [troubleshooting](docs/troubleshooting.md), [language extension](docs/localization.md), and [contributing](CONTRIBUTING.md) for maintenance details. To package the extension from source, run `npm ci --prefix vscode-extension` and `npm run package --prefix vscode-extension` with Node.js 22+.
