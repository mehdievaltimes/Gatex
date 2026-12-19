# Extending language support

New projects currently start in English (`en`) with Babel's `english` support. Locale strings are stored in `templates/locales/en.json`; values are rendered into the paper, homework, and application templates. The language code is written to `project.yml` as descriptive metadata. Changing that value later does not translate the source or change Babel.

To add a locale, copy `en.json` to a new language-code filename and keep its keys. Set `babel` to the language name supported by Babel, then translate the titles, author label, section headings, and starter text. Escape LaTeX special characters such as `%`, `&`, `_`, and `#` in ordinary text. In JSON, double each literal backslash.

The CLI discovers locale files automatically. When more than one locale is present, it prompts for a language; `--language` can select one directly. To offer additional locales in the VS Code creator, add a language choice in `vscode-extension/create-project.js` and pass it to the project helper. The creator currently uses English without a language prompt.

Generate paper, homework, and application projects, inspect their `.tex` files, and compile them with Tectonic. Check headings, abstract labels, punctuation, dates, bibliography localization, and PDF text. Confirm any required TeX packages, fonts, and language data are available to Tectonic, and note them in the generated-project README. Confirm exact package and font requirements before describing a locale as supported.

The templates use Babel, `csquotes`, and `natbib`. Tectonic compiles with XeTeX and reads UTF-8 natively, so fonts can be set with `fontspec`. Other scripts may need different fonts or a revised preamble. Tectonic downloads packages on first use; a translated locale alone does not establish support for right-to-left scripts or other complex shaping.
