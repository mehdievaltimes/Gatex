# Inkwell for VS Code

Inkwell is a focused LaTeX workspace for VS Code. It keeps source and PDF side by side and rebuilds the PDF with Tectonic as you write.

Inkwell 0.1.3 is distributed as a local VSIX with extension ID `inkwell-local.inkwell`; it is not on the VS Code Marketplace. It needs no other extension: Inkwell builds with Tectonic and shows the PDF in its own tab, with double-click to jump to the source. Disable LaTeX Workshop if you have it, or it will also build on save.

## Install

1. Install VS Code 1.96+ and [Tectonic](https://tectonic-typesetting.github.io/) on `PATH`. Creating projects from the templates also needs Python 3.9+.
2. Choose **Extensions → … → Install from VSIX…** and select `inkwell-0.1.3.vsix`.
3. Open a trusted folder and click the Inkwell document icon in the activity bar.

## Create a project

Click **New paper**, choose **Research paper**, **Homework**, or **Application**, enter a project name, and choose a parent folder. Inkwell creates a standalone folder with an English LaTeX skeleton, an empty bibliography file, editor settings, a build helper, and local Git history. It never overwrites an existing destination or commits files automatically.

The paper skeleton has title, author, abstract, introduction, and conclusion fields. The homework skeleton has title, author, and numbered problem sections. The application skeleton has title, author, statement, and background sections with a bibliography. Both use the standard `article` class and can be adapted to a publisher's class and submission requirements.

## Write

Any folder with a `.tex` file that starts with `\documentclass` works; `project.yml` is optional. Inkwell saves after a short pause and rebuilds when a source, bibliography or figure changes. Errors are underlined only after 3 seconds without typing, so a command you are still writing is not flagged. Click **Build PDF** to build now and reopen a closed PDF. In a project with several documents, Build PDF and the PDF tab follow the file you are editing: a section file builds its root (named by its `% !TeX root` line), and each document gets its own PDF in `build/`. Double-click text in the PDF to jump to the nearby source location. Build output is in the **Inkwell** output channel.

## Write together

Click **Write together** in the sidebar to host the open project from your computer. Inkwell copies an invite; send it privately to your co-authors. They click **Join a co-author**, paste it and, the first time, choose an empty folder. Edits, files, figures and cursors then travel between the copies, encrypted, with no server in between. Every author keeps a full copy, builds their own PDF, and can host the next session; edits made while apart merge on reconnect. While live, the status bar shows who is connected; the **Inkwell: Write Together (Host)**, **Join a Co-author** and **Stop Live Editing** commands do the same as the buttons.

Co-authors on your network connect directly; for others, Inkwell asks your router to forward a port (UPnP), which most campus and office networks refuse. Settings: `inkwell.live.name` (your displayed name, default your Git user name), `inkwell.live.port` (default 47100) and `inkwell.live.forwardPort`.

## Build and configuration

Generated projects include `scripts/lwf.py`, so they remain buildable after the framework checkout is removed. In the project terminal, run:

```sh
python3 scripts/lwf.py build
```

Builds use Tectonic. The PDF and logs are stored in `build/`, which is excluded from Git.

The VSIX includes the project creator and canonical templates. From the framework root, Node.js 22+ and npm can package a local VSIX:

```sh
npm ci --prefix vscode-extension
npm run package --prefix vscode-extension
```

Packaging writes `dist/inkwell-0.1.3.vsix`; it does not publish or install the extension.
