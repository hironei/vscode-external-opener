// @ts-check
'use strict';

const fs = require('node:fs');
const { promisify } = require('node:util');
const vscode = require('vscode');
const { createGuard, createSharedGuard } = require('./guard');
const { createLauncher } = require('./launcher');
const { createHandler } = require('./opener');

const VIEW_TYPE = 'externalOpener.editor';
const guard = createGuard();

/** @param {vscode.ExtensionContext} context */
function activate(context) {
  const handle = createHandler({
    // ユーザー（グローバル）設定だけを読む。ワークスペース設定は無視する。
    getAllowed: () => vscode.workspace.getConfiguration('externalOpener').inspect('allowedExtensions')?.globalValue,
    remoteName: vscode.env.remoteName,
    platform: process.platform,
    realpath: promisify(fs.realpath.native),
    stat: (uri) => Promise.resolve(vscode.workspace.fs.stat(uri)),
    fileType: { File: vscode.FileType.File, Directory: vscode.FileType.Directory },
    launch: createLauncher(),
    guard,
    sharedGuard: createSharedGuard(context.globalState),
    notifyInfo: (message) => { void vscode.window.showInformationMessage(message); },
    notifyError: (message) => { void vscode.window.showErrorMessage(message); },
    openDefault: (uri, viewColumn) => vscode.commands.executeCommand('vscode.openWith', uri, 'default', viewColumn),
  });

  /** @type {vscode.CustomReadonlyEditorProvider} */
  const provider = {
    openCustomDocument: (uri) => ({ uri, dispose() {} }),
    // VS Code がエディタの表示（Webview の割り当て）を終える前にタブを閉じると、
    // 「Unable to open … OverlayWebview has been disposed」のエラーになる。
    // そのため、この呼び出しはすぐに返し、処理は次のイベントループの周回で始める。
    resolveCustomEditor: (document, panel, token) => {
      setImmediate(() => { handle(document, panel, token).catch(() => {}); });
    },
  };
  context.subscriptions.push(
    vscode.window.registerCustomEditorProvider(VIEW_TYPE, provider, { supportsMultipleEditorsPerDocument: true }),
  );
}

function deactivate() {
  guard.clear();
}

module.exports = { activate, deactivate };
