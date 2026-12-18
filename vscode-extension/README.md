# Gatex for VS Code

Gatex is a focused LaTeX workspace for VS Code. It keeps source and PDF side by side, saves edits automatically, refreshes the preview after successful builds, and uses VS Code Source Control for Git.

Gatex 0.1.3 is distributed as a local VSIX with extension ID `gatex-local.gatex`; it is not on the VS Code Marketplace. The extension depends on LaTeX Workshop for source editing, compilation, PDF viewing, and SyncTeX navigation.

## Install

1. Install VS Code 1.96+, [Tectonic](https://tectonic-typesetting.github.io/), and Python 3.9+ on `PATH`.
2. Choose **Extensions → … → Install from VSIX…** and select `gatex-0.1.3.vsix`.
3. Open a trusted folder and click the Gatex document icon in the activity bar.

## Create a project

Click **New project**, choose **Research paper** or **Notes**, enter a project name, and choose a parent folder. Gatex creates a standalone folder with an English LaTeX skeleton, an empty bibliography file, editor settings, a build helper, and local Git history. It never overwrites an existing destination or commits files automatically.

The paper skeleton has title, author, abstract, introduction, and conclusion fields. The notes skeleton has title, author, and a notes section. Both use the standard `article` class and can be adapted to a publisher's class and submission requirements.

## Write

Auto Save saves source after an 800 ms pause. LaTeX Workshop rebuilds when saved source dependencies change; Gatex refreshes the PDF after a successful build. Click **Build PDF** to build now, **Show PDF** to restore the writing layout, and **Review changes** to open VS Code Source Control. Double-click text in the PDF to jump to the nearby source location.

The Writing Files view focuses on `.tex`, `.bib`, and figure files. Use its toolbar to create files or folders and import assets. Advanced controls reveal setup files, project settings, and build output.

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

Packaging writes `dist/gatex-0.1.3.vsix`; it does not publish or install the extension.
