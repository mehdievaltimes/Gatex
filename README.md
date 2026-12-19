# Inkwell

A LaTeX writing workspace for VS Code. Source and PDF sit side by side, and co-authors can write together directly, with no server or account.

## Install

1. Install VS Code 1.96+ and [Tectonic](https://tectonic-typesetting.github.io/) (`brew install tectonic` on macOS).
2. Package the extension: `npm ci --prefix vscode-extension && npm run package --prefix vscode-extension`
3. In VS Code, choose **Extensions → … → Install from VSIX…** and select `dist/inkwell-1.4.0.vsix`.

## Use

- **New paper:** choose Research paper (NeurIPS style), Homework, or Application (statement of purpose layout).
- **Build PDF:** builds the file you are editing and opens its PDF beside it.
- **Write together:** host the project and send the invite. Co-authors click **Join a co-author** and paste it.

Details are in [the extension README](vscode-extension/README.md). Problems are in [troubleshooting](docs/troubleshooting.md).

## Develop

```sh
python3 -m unittest discover -s tests -p "test_*.py"
npm test --prefix vscode-extension
python3 tests/check_tex.py    # needs Tectonic
```

See [CONTRIBUTING.md](CONTRIBUTING.md).
