# {{ name }}

This standalone LaTeX {{ kind }} project uses `{{ source }}` as its root document. The starter is English (`{{ language }}`), UTF-8, and based on the standard `article` class. Add your content, bibliography records, figures, and any publisher-specific class or requirements here.

## Open and write

Open this folder in VS Code with Gatex installed. Install [Tectonic](https://tectonic-typesetting.github.io/), which downloads only the TeX packages a document needs on first build and caches them.

Click the Gatex document icon and **Show PDF** to open source and preview side by side. Edit `.tex` and `.bib` files under **Writing Files**. Auto Save saves after an 800 ms pause; saved source changes trigger a build, and the PDF refreshes after a successful compilation. Use **Build PDF** for a manual build. Double-click PDF text to jump to its nearby source location.

Gatex checks for Tectonic on `PATH` before its initial and manual build actions. An existing PDF can still be opened when tools are unavailable.

## Write together

To edit with co-authors in real time, click **Start** under **Live editing** in the Gatex sidebar and send them the invite Gatex copies. They click **Join**, paste it and choose an empty folder the first time. Every author keeps a full copy and builds their own PDF; edits made while apart merge when you connect again. Live editing keeps its history in `.gatex/`, which Git ignores.

## Build

Run this command in the project folder:

```sh
python3 scripts/lwf.py build
```

The helper runs Tectonic, which compiles with XeTeX and runs the TeX and bibliography passes itself. It stores the PDF and logs in `build/`. Build output is excluded from Git. If compilation fails, the helper reports the log path and keeps the last successful PDF.

## Files and history

- `{{ source }}` is the root document. Paper sections are in `sections/`; notes have a single editable section file.
- `references.bib` starts empty. Add entries and cite them from the document.
- Put figures in `figures/`. Add further LaTeX packages or classes to the source as needed; Tectonic downloads the packages it uses.
- `project.yml` stores the project name, type, language, and source. Language is descriptive metadata; change the Babel declaration and source text directly when adapting the document.
- `scripts/lwf.py` and `.vscode/` provide portable builds and editor settings.

Gatex initializes local Git history on `main` but creates no commit. Use **Review changes** in Gatex or VS Code's Source Control to inspect and commit your work. Configure your Git identity if needed:

```sh
git config user.name "Your Name"
git config user.email "you@example.com"
```

Keep this folder, including its hidden configuration files, together when moving or sharing the project. The project remains ordinary LaTeX: `tectonic {{ source }}` builds it without Gatex.
