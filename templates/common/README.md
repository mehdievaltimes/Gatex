# {{ name }}

Standalone LaTeX {{ kind }} project. Root document: `{{ source }}`.

- Write in `{{ source }}` and `sections/`. Add citations to `references.bib`.
- Open this folder with the Inkwell extension, or build from a terminal with `python3 scripts/lwf.py build` (needs Tectonic).
- The PDF and logs go to `build/`.
- Keep this folder together when you move it. `.inkwell/` holds live-editing history.
