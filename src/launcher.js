// @ts-check
'use strict';

const path = require('node:path');
const childProcess = require('node:child_process');

const SYSTEM_ROOT_PATTERN = /^[A-Za-z]:\\[^"<>|?*\x00-\x1f]*$/;

/**
 * 固定の explorer.exe の絶対パスを返す。SystemRoot が不正なら C:\Windows を使う。
 * @param {Record<string, string | undefined>} env
 */
function resolveExplorerExe(env) {
  const root = env.SystemRoot;
  const base = typeof root === 'string' && SYSTEM_ROOT_PATTERN.test(root) ? root : 'C:\\Windows';
  return path.win32.join(base, 'explorer.exe');
}

/**
 * @param {{ spawn?: typeof childProcess.spawn, env?: Record<string, string | undefined> }} [deps]
 * @returns {(fsPath: string) => Promise<void>} 起動できたら resolve、起動に失敗したら reject する関数
 */
function createLauncher(deps = {}) {
  const spawn = deps.spawn || childProcess.spawn;
  const env = deps.env || process.env;
  return function launch(fsPath) {
    return new Promise((resolve, reject) => {
      const child = spawn(resolveExplorerExe(env), ['"' + fsPath + '"'], {
        shell: false,
        windowsVerbatimArguments: true,
        windowsHide: true,
        detached: true,
        stdio: 'ignore',
      });
      child.once('spawn', () => resolve());
      child.on('error', reject);
      child.unref();
    });
  };
}

module.exports = { resolveExplorerExe, createLauncher };
