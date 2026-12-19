'use strict';

// Inkwell's own PDF tab: pdf.js in a webview, refreshed when the file changes.
// Double-click jumps to the source line; after a build the PDF follows the cursor.
const crypto = require('node:crypto');
const path = require('node:path');
const vscode = require('vscode');
const synctex = require('./synctex');

const VIEW_TYPE = 'inkwell.pdf';

class PdfViewer {
  constructor(context, output) {
    this.context = context;
    this.output = output;
    this.panels = new Set();
    this.disposable = vscode.window.registerCustomEditorProvider(VIEW_TYPE, this, {
      webviewOptions: { retainContextWhenHidden: true },
      supportsMultipleEditorsPerDocument: false,
    });
  }

  openCustomDocument(uri) {
    return { uri, dispose() {} };
  }

  resolveCustomEditor(document, panel) {
    const uri = document.uri;
    const media = vscode.Uri.joinPath(this.context.extensionUri, 'media');
    const pdfjs = vscode.Uri.joinPath(this.context.extensionUri, 'out', 'pdfjs');
    panel.webview.options = { enableScripts: true, localResourceRoots: [media, pdfjs] };
    panel.webview.html = html(panel.webview, media, pdfjs);
    const entry = { uri, panel };
    this.panels.add(entry);
    const send = async () => {
      try {
        const bytes = await vscode.workspace.fs.readFile(uri);
        // Send base64 text: webview messages do not preserve typed arrays, so raw bytes arrive unreadable.
        await panel.webview.postMessage({ type: 'pdf', data: Buffer.from(bytes).toString('base64') });
      } catch (error) {
        this.output.appendLine(`PDF ${uri.fsPath}: ${error.message || error}`);
      }
    };
    let timer;
    const changed = () => { clearTimeout(timer); timer = setTimeout(() => void send(), 120); };
    const watcher = vscode.workspace.createFileSystemWatcher(
      new vscode.RelativePattern(vscode.Uri.file(path.dirname(uri.fsPath)), path.basename(uri.fsPath)));
    const subscriptions = [
      watcher, watcher.onDidChange(changed), watcher.onDidCreate(changed),
      panel.webview.onDidReceiveMessage(message => {
        if (message?.type === 'ready') void send();
        else if (message?.type === 'sync') void this.toSource(uri, message);
      }),
    ];
    panel.onDidDispose(() => {
      clearTimeout(timer);
      this.panels.delete(entry);
      for (const item of subscriptions) item.dispose();
    });
  }

  async toSource(pdf, { page, x, y }) {
    if (![page, x, y].every(Number.isFinite)) return;
    try {
      const sync = await synctex.load(pdf.fsPath, path.dirname(path.dirname(pdf.fsPath)));
      const hit = synctex.toSource(sync, page, x, y);
      if (!hit) return;
      const document = await vscode.workspace.openTextDocument(vscode.Uri.file(hit.file));
      const line = Math.min(Math.max(hit.line - 1, 0), document.lineCount - 1);
      const position = new vscode.Position(line, 0);
      const editor = await vscode.window.showTextDocument(document, {
        viewColumn: vscode.ViewColumn.One, selection: new vscode.Selection(position, position),
      });
      editor.revealRange(new vscode.Range(position, position), vscode.TextEditorRevealType.InCenterIfOutsideViewport);
    } catch (error) {
      this.output.appendLine(`SyncTeX: ${error.message || error}`);
    }
  }

  /** Scrolls an open PDF to where a source line was typeset. */
  async toPdf(pdf, file, line) {
    const entries = [...this.panels].filter(entry => entry.uri.toString() === pdf.toString());
    if (!entries.length) return;
    try {
      const sync = await synctex.load(pdf.fsPath, path.dirname(path.dirname(pdf.fsPath)));
      const spot = synctex.toPdf(sync, file, line);
      if (spot) for (const entry of entries) void entry.panel.webview.postMessage({ type: 'scroll', ...spot });
    } catch { /* No SyncTeX yet. */ }
  }

  dispose() {
    this.disposable.dispose();
  }
}

function html(webview, media, pdfjs) {
  const nonce = crypto.randomBytes(18).toString('base64');
  const asset = (base, name) => webview.asWebviewUri(vscode.Uri.joinPath(base, name)).toString();
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src ${webview.cspSource} blob: data:; font-src blob: data:; style-src ${webview.cspSource}; script-src 'nonce-${nonce}' ${webview.cspSource}; connect-src ${webview.cspSource}; worker-src blob:;">
<link rel="stylesheet" href="${asset(media, 'pdf-viewer.css')}">
</head>
<body data-pdfjs="${asset(pdfjs, 'pdf.min.mjs')}" data-worker="${asset(pdfjs, 'pdf.worker.min.mjs')}">
<div id="pages"></div>
<script type="module" nonce="${nonce}" src="${asset(media, 'pdf-viewer.js')}"></script>
</body>
</html>`;
}

module.exports = { PdfViewer, VIEW_TYPE };
