# {{ name }}

This standalone LaTeX {{ kind }} project uses `{{ source }}` as its root document. The starter is English (`{{ language }}`), UTF-8, and based on the standard `article` class. Add your content, bibliography records, figures, and any publisher-specific class or requirements here.

## Open and write

Open this folder in VS Code with Inkwell installed. Install [Tectonic](https://tectonic-typesetting.github.io/), which downloads only the TeX packages a document needs on first build and caches them.

Source and PDF open side by side. Edits are saved after a short pause and the PDF rebuilds; errors are underlined once you stop typing for 3 seconds. Use **Build PDF** in the Inkwell sidebar to build now or reopen a closed PDF. Double-click PDF text to jump to its nearby source location.

## Write together

To edit with co-authors in real time, click **Write together** in the Inkwell sidebar and send them the invite Inkwell copies. They click **Join a co-author**, paste it and choose an empty folder the first time. Every author keeps a full copy and builds their own PDF; edits made while apart merge when you connect again. Live editing keeps its history in `.inkwell/`, which Git ignores.

## Build

Run this command in the project folder:

```sh
python3 scripts/lwf.py build
```

The helper runs Tectonic, which compiles with XeTeX and runs the TeX and bibliography passes itself. It stores the PDF and logs in `build/`. Build output is excluded from Git. If compilation fails, the helper reports the log path and keeps the last successful PDF.

## Files and history

- `{{ source }}` is the root document. Sections are in `sections/`; each template has its own starter sections.
- `references.bib` starts empty. Add entries and cite them from the document.
- Put figures in `figures/`. Add further LaTeX packages or classes to the source as needed; Tectonic downloads the packages it uses.
- `project.yml` stores the project name, type, language, and source. Language is descriptive metadata; change the Babel declaration and source text directly when adapting the document.
- `scripts/lwf.py` and `.vscode/` provide portable builds and editor settings.

Inkwell initializes local Git history on `main` but creates no commit. Use VS Code's Source Control view to inspect and commit your work. Configure your Git identity if needed:

```sh
git config user.name "Your Name"
git config user.email "you@example.com"
```

Keep this folder, including its hidden configuration files, together when moving or sharing the project. The project remains ordinary LaTeX: `tectonic {{ source }}` builds it without Inkwell.
