// @ts-check
'use strict';

const { validate, checkRealPath } = require('./policy');

const HTML =
  '<!DOCTYPE html><html lang="ja"><head><meta charset="UTF-8">' +
  '<meta http-equiv="Content-Security-Policy" content="default-src \'none\'">' +
  '</head><body><p>外部アプリで開いています…</p></body></html>';

/**
 * @typedef {object} Deps
 * @property {() => unknown} getAllowed ユーザー（グローバル）設定の許可拡張子
 * @property {string | undefined} remoteName
 * @property {string} platform
 * @property {(fsPath: string) => Promise<string>} realpath 実体パスの解決（メタデータのみ）
 * @property {(uri: any) => Promise<{ type: number }>} stat
 * @property {{ File: number, Directory: number }} fileType
 * @property {(fsPath: string) => Promise<void>} launch
 * @property {ReturnType<typeof import('./guard').createGuard>} guard
 * @property {{ claim: (p: string) => Promise<'ok' | 'recent'>, commit: (p: string) => void, release: (p: string) => Promise<void> }} sharedGuard 複数ウィンドウ共通の重複防止（起動前に確保し、確保できなければ起動しない）
 * @property {(message: string) => void} notifyInfo
 * @property {(message: string) => void} notifyError
 * @property {(uri: any, viewColumn: any) => PromiseLike<unknown>} openDefault 通常のエディタで開く
 */

/** @param {unknown} e */
const errText = (e) => (e instanceof Error ? e.message : String(e));

/** @typedef {{ kind: 'launched' } | { kind: 'silent' } | { kind: 'guard' } | { kind: 'invalid', message: string } | { kind: 'launch-error', message: string } | { kind: 'claim-error', message: string }} Outcome */

/**
 * @param {Deps} deps
 * @returns {(document: { uri: any }, panel: any, token?: { isCancellationRequested: boolean }) => Promise<void>} resolveCustomEditor の本体
 */
function createHandler(deps) {
  /**
   * 何をするかを決め、起動の前にパネルを閉じる。
   * @param {any} uri
   * @param {() => boolean} isAbandoned 取り消し・クローズ・非アクティブのいずれか
   * @param {() => void} closePanel
   * @returns {Promise<Outcome>}
   */
  async function run(uri, isAbandoned, closePanel) {
    /** 放棄済みなら、どの結果でも通知も開き直しもしない。 @param {Outcome} o @returns {Outcome} */
    const unlessAbandoned = (o) => (isAbandoned() ? { kind: 'silent' } : o);
    const fsPath = uri.fsPath;
    const checked = validate({
      scheme: uri.scheme,
      fsPath,
      remoteName: deps.remoteName,
      platform: deps.platform,
      allowedRaw: deps.getAllowed(),
    });
    if (!checked.ok) return unlessAbandoned({ kind: 'invalid', message: `${checked.message}${checked.hint}` });

    if (deps.guard.begin(fsPath) !== 'ok') return unlessAbandoned({ kind: 'guard' });
    let launched = false;
    try {
      const notFound = { kind: /** @type {const} */ ('invalid'), message: 'ファイルが見つからないか、ファイルではありません。パスを確認してください。' };
      let stat;
      try {
        const real = await deps.realpath(fsPath);
        const local = checkRealPath(real);
        if (!local.ok) return unlessAbandoned({ kind: 'invalid', message: `${local.message}${local.hint}` });
        stat = await deps.stat(uri);
      } catch {
        return unlessAbandoned(notFound);
      }
      if (!(stat.type & deps.fileType.File) || (stat.type & deps.fileType.Directory)) return unlessAbandoned(notFound);
      // 起動直前の確認。ここまでで放棄されていたら何もしない。
      if (isAbandoned()) return { kind: 'silent' };
      // 以降の待機（共有領域の更新・起動）でタブを待たせないよう、先に閉じる。
      closePanel();
      let claim = /** @type {'ok' | 'recent'} */ ('ok');
      try {
        claim = await deps.sharedGuard.claim(fsPath);
      } catch (e) {
        // 重複防止の記録を保存・確認できないときは、安全側に倒して起動しない。
        return { kind: 'claim-error', message: errText(e) };
      }
      if (claim !== 'ok') return { kind: 'guard' };
      try {
        await deps.launch(fsPath);
      } catch (e) {
        await deps.sharedGuard.release(fsPath).catch(() => {});
        return { kind: 'launch-error', message: errText(e) };
      }
      launched = true;
      deps.sharedGuard.commit(fsPath);
      return { kind: 'launched' };
    } finally {
      deps.guard.end(fsPath, launched);
    }
  }

  return async function resolveCustomEditor(document, panel, token) {
    panel.webview.options = { enableScripts: false };
    panel.webview.html = HTML;
    const viewColumn = panel.viewColumn;
    const uri = document.uri;

    // 自分で閉じる前に他者（ユーザー操作など）に閉じられたかを追跡する。
    let closedByOther = false;
    let closing = false;
    const sub = panel.onDidDispose(() => { if (!closing) closedByOther = true; });
    const isAbandoned = () => !closing && (Boolean(token && token.isCancellationRequested) || closedByOther || !panel.active);
    const closePanel = () => {
      if (closing) return;
      closing = true;
      sub.dispose();
      panel.dispose();
    };

    /** @type {Outcome} */
    let outcome;
    try {
      outcome = await run(uri, isAbandoned, closePanel);
    } catch (e) {
      outcome = isAbandoned() ? { kind: 'silent' } : { kind: 'launch-error', message: errText(e) };
    } finally {
      closePanel();
    }

    if (outcome.kind === 'guard') {
      deps.notifyInfo('同じファイルをつい先ほど起動したため、再度の起動を行いませんでした。OS の関連付けが VS Code 自身になっている場合は、関連付けを変更してください。');
    } else if (outcome.kind === 'claim-error') {
      deps.notifyError(`重複起動を防ぐための記録を保存・確認できなかったため、ファイルを開きませんでした（${outcome.message}）。もう一度操作してください。`);
    } else if (outcome.kind === 'launch-error') {
      deps.notifyError(`外部アプリの起動に失敗しました: ${outcome.message}`);
    } else if (outcome.kind === 'invalid') {
      deps.notifyError(`外部アプリで開けませんでした。${outcome.message}通常のエディタで開きます。`);
      try {
        await deps.openDefault(uri, viewColumn);
      } catch (e) {
        deps.notifyError(`通常のエディタでも開けませんでした: ${errText(e)}`);
      }
    }
  };
}

module.exports = { HTML, createHandler };
