// @ts-check
'use strict';

/** 許可リストに入っていても常に拒否する拡張子（実行形式・スクリプト・ショートカット・インストーラ等）。 */
const BLOCKED_EXTENSIONS = new Set((
  'exe com bat cmd ps1 psm1 psd1 ps1xml psc1 vbs vbe js jse wsf wsh ws wsc sct hta ' +
  'msi msp mst msix msixbundle appx appxbundle appinstaller scr pif lnk url website ' +
  'library-ms search-ms searchconnector-ms settingcontent-ms cpl msc dll ocx sys drv ' +
  'jar reg inf scf application appref-ms gadget vb vbscript xbap diagcab chm hlp shb shs ' +
  'mde mda ade adp accde iso img vhd vhdx py pyw pl rb sh'
).split(' '));

// ドット・Windows のファイル名に使えない文字・制御文字を含まない、空でない文字列（内部の空白は可。前後は trim 済み）。
const ENTRY_PATTERN = /^[^.\\/:*?"<>|\x00-\x1f\x7f]+$/u;

/**
 * 設定値から許可拡張子の集合を作る。不正な値は無視する。
 * @param {unknown} raw
 * @returns {Set<string>}
 */
function normalizeAllowedExtensions(raw) {
  const result = new Set();
  if (!Array.isArray(raw)) return result;
  for (const item of raw) {
    if (typeof item !== 'string') continue;
    let value = item.trim().normalize('NFC').toLowerCase().normalize('NFC');
    if (value.startsWith('.')) value = value.slice(1);
    if (ENTRY_PATTERN.test(value)) result.add(value);
  }
  return result;
}

/**
 * ファイル名末尾の拡張子（最後の `.` より後ろ、小文字）を返す。
 * @param {string} fsPath
 * @returns {{ ok: true, ext: string | undefined } | { ok: false }}
 */
function getExtension(fsPath) {
  const base = fsPath.slice(Math.max(fsPath.lastIndexOf('\\'), fsPath.lastIndexOf('/')) + 1);
  if (/[. ]$/.test(base)) return { ok: false };
  const dot = base.lastIndexOf('.');
  if (dot < 0) return { ok: true, ext: undefined };
  return { ok: true, ext: base.slice(dot + 1).normalize('NFC').toLowerCase().normalize('NFC') };
}

/**
 * 実体パス（シンボリックリンクや割り当てドライブの解決後）がローカルドライブか確認する。
 * @param {string} realPath
 */
function checkRealPath(realPath) {
  if (realPath.startsWith('\\\\') || !/^[A-Za-z]:\\/.test(realPath)) {
    return fail('network', 'ネットワーク上のファイル（割り当てドライブ・リンク経由を含む）は対象外です。', 'ローカルドライブ上の実ファイルを開いてください。');
  }
  return { ok: /** @type {const} */ (true) };
}

/**
 * @param {string} code
 * @param {string} message
 * @param {string} hint
 */
function fail(code, message, hint) {
  return { ok: /** @type {const} */ (false), code, message, hint };
}

/**
 * ファイルを外部アプリで開いてよいかを、メタデータを参照せずに判定する。
 * @param {{ scheme: string, fsPath: string, remoteName: string | undefined, platform: string, allowedRaw: unknown }} input
 * @returns {{ ok: true, ext: string } | { ok: false, code: string, message: string, hint: string }}
 */
function validate(input) {
  const { scheme, fsPath, remoteName, platform, allowedRaw } = input;
  if (remoteName !== undefined) {
    return fail('remote', 'リモート環境では外部アプリで開けません。', 'ローカルの Windows 上の VS Code で開いてください。');
  }
  if (platform !== 'win32') {
    return fail('platform', 'Windows 以外では外部アプリで開けません。', 'この拡張機能は Windows 専用です。');
  }
  if (scheme !== 'file') {
    return fail('scheme', 'ローカルファイル以外は外部アプリで開けません。', 'ローカルディスク上のファイルを開いてください。');
  }
  if (typeof fsPath !== 'string' || !/^[A-Za-z]:\\/.test(fsPath) ||
      fsPath.indexOf(':', 2) !== -1 || /[\x00-\x1f\x7f"]/.test(fsPath)) {
    return fail('path', 'このパスは外部アプリで開けません。', 'ローカルドライブ上のパスか確認してください（ネットワーク共有や特殊なパスは対象外です）。');
  }
  const parsed = getExtension(fsPath);
  if (!parsed.ok) {
    return fail('trailing', 'ファイル名の末尾が「.」または空白のため開けません。', 'ファイル名を確認してください。');
  }
  const ext = parsed.ext;
  if (ext === undefined) {
    return fail('no-extension', '拡張子がないファイルは外部アプリで開けません。', 'ファイル名に拡張子があるか確認してください。');
  }
  if (BLOCKED_EXTENSIONS.has(ext)) {
    return fail('blocked', `拡張子 .${ext} は安全のため外部アプリで開けません。`, '実行形式・スクリプト等は設定で許可しても開けません。');
  }
  if (!normalizeAllowedExtensions(allowedRaw).has(ext)) {
    return fail('not-allowed', `拡張子 .${ext} は許可されていません。`, 'ユーザー設定の externalOpener.allowedExtensions に追加してください（ワークスペース設定は無効です）。');
  }
  return { ok: true, ext };
}

module.exports = { BLOCKED_EXTENSIONS, normalizeAllowedExtensions, getExtension, validate, checkRealPath };
