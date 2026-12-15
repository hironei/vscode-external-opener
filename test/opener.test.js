'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { createHandler, HTML } = require('../src/opener');
const { createGuard, createSharedGuard, WINDOW_MS } = require('../src/guard');

function setup(over = {}) {
  const log = { launch: [], info: [], error: [], open: [], stat: [], shared: [], released: [], order: [] };
  const deps = {
    getAllowed: () => ['xlsx'],
    remoteName: undefined,
    platform: 'win32',
    realpath: async (p) => p,
    sharedGuard: { claim: async (p) => { log.shared.push(p); return 'ok'; }, commit() {}, release: async (p) => { log.released.push(p); } },
    stat: async (uri) => { log.stat.push(uri); return { type: 1 }; },
    fileType: { File: 1, Directory: 2 },
    launch: async (p) => { log.launch.push(p); },
    guard: createGuard(() => 0),
    notifyInfo: (m) => log.info.push(m),
    notifyError: (m) => log.error.push(m),
    openDefault: async (uri, col) => { log.open.push([uri, col]); },
    ...over,
  };
  const panel = {
    viewColumn: 3,
    active: true,
    disposed: 0,
    listeners: [],
    onDidDispose(l) { this.listeners.push(l); return { dispose: () => { this.listeners = this.listeners.filter((x) => x !== l); } }; },
    webview: { options: undefined, html: '' },
    dispose() { this.disposed++; for (const l of [...this.listeners]) l(); },
  };
  const uri = { scheme: 'file', fsPath: 'C:\\日本語\\a b.xlsx' };
  return { log, deps, panel, uri, run: (u = uri, token) => createHandler(deps)({ uri: u }, panel, token) };
}

test('許可されたファイルを起動し、パネルを閉じる', async () => {
  const s = setup();
  await s.run();
  assert.deepStrictEqual(s.log.launch, ['C:\\日本語\\a b.xlsx']);
  assert.strictEqual(s.panel.disposed, 1);
  assert.deepStrictEqual(s.panel.webview.options, { enableScripts: false });
  assert.strictEqual(s.panel.webview.html, HTML);
  assert.match(HTML, /default-src 'none'/);
  assert.deepStrictEqual([s.log.info, s.log.error, s.log.open], [[], [], []]);
});

test('検証失敗: 通知して default で開き直す', async () => {
  const s = setup({ getAllowed: () => [] });
  await s.run();
  assert.strictEqual(s.log.launch.length, 0);
  assert.strictEqual(s.log.stat.length, 0);
  assert.strictEqual(s.log.error.length, 1);
  assert.deepStrictEqual(s.log.open, [[s.uri, 3]]);
  assert.strictEqual(s.panel.disposed, 1);
});

test('存在しない・ファイルでない場合は通知して開き直す', async () => {
  for (const stat of [async () => { throw new Error('ENOENT'); }, async () => ({ type: 2 }), async () => ({ type: 3 })]) {
    const s = setup({ stat });
    await s.run();
    assert.strictEqual(s.log.launch.length, 0);
    assert.strictEqual(s.log.open.length, 1);
    assert.strictEqual(s.log.error.length, 1);
    assert.strictEqual(s.panel.disposed, 1);
  }
});

test('ファイル種別がシンボリックリンク付きファイル(type 65)でも起動する', async () => {
  const s = setup({ stat: async () => ({ type: 65 }) });
  await s.run();
  assert.strictEqual(s.log.launch.length, 1);
});

test('ガード: 直近に起動済みなら再起動も開き直しもしない', async () => {
  const s = setup();
  await s.run();
  const s2 = { ...s };
  await createHandler(s.deps)({ uri: s.uri }, s.panel);
  assert.strictEqual(s2.log.launch.length, 1);
  assert.strictEqual(s.log.info.length, 1);
  assert.strictEqual(s.log.open.length, 0);
  assert.strictEqual(s.panel.disposed, 2);
});

test('ガード: 同時起動は 1 回だけ', async () => {
  let release;
  const gate = new Promise((r) => { release = r; });
  const s = setup({ launch: async (p) => { s.log.launch.push(p); await gate; } });
  const p1 = s.run();
  const p2 = createHandler(s.deps)({ uri: s.uri }, { ...s.panel, webview: {}, dispose() {}, onDidDispose: () => ({ dispose() {} }) });
  await new Promise((r) => setImmediate(r));
  release();
  await Promise.all([p1, p2]);
  assert.strictEqual(s.log.launch.length, 1);
  assert.strictEqual(s.log.info.length, 1);
  assert.strictEqual(s.log.open.length, 0);
});

test('起動エラー: エラー通知のみ（再試行・開き直しなし）、パネルは閉じる', async () => {
  const s = setup({ launch: async () => { throw new Error('ENOENT explorer'); } });
  await s.run();
  assert.strictEqual(s.log.error.length, 1);
  assert.match(s.log.error[0], /ENOENT explorer/);
  assert.strictEqual(s.log.open.length, 0);
  assert.strictEqual(s.panel.disposed, 1);
  // 失敗は記録されないので、後の再操作は起動を試みる
  s.deps.launch = async (p) => { s.log.launch.push(p); };
  await createHandler(s.deps)({ uri: s.uri }, s.panel);
  assert.strictEqual(s.log.launch.length, 1);
});

test('開き直しコマンドの失敗は通知し、ループしない', async () => {
  const s = setup({ getAllowed: () => [], openDefault: async () => { throw new Error('nope'); } });
  await s.run();
  assert.strictEqual(s.log.error.length, 2);
  assert.strictEqual(s.panel.disposed, 1);
});

test('想定外の例外でもパネルは閉じる', async () => {
  const s = setup({ getAllowed: () => { throw new Error('cfg'); } });
  await s.run();
  assert.strictEqual(s.panel.disposed, 1);
  assert.strictEqual(s.log.error.length, 1);
  assert.strictEqual(s.log.launch.length, 0);
});

test('リモート/非 file は起動しない', async () => {
  const s = setup({ remoteName: 'ssh-remote' });
  await s.run();
  assert.strictEqual(s.log.launch.length, 0);
  const s2 = setup();
  await s2.run({ scheme: 'untitled', fsPath: 'C:\\a.xlsx' });
  assert.strictEqual(s2.log.launch.length, 0);
});

test('キャンセル: stat 待ち中に取り消されたら起動も通知も開き直しもしない', async () => {
  let resolveStat;
  const s = setup({ stat: () => new Promise((r) => { resolveStat = r; }) });
  const token = { isCancellationRequested: false };
  const p = s.run(s.uri, token);
  await new Promise((r) => setImmediate(r));
  token.isCancellationRequested = true;
  resolveStat({ type: 1 });
  await p;
  assert.strictEqual(s.log.launch.length, 0);
  assert.deepStrictEqual([s.log.info, s.log.error, s.log.open], [[], [], []]);
  assert.strictEqual(s.panel.disposed, 1);
  // in-flight は解放されている
  token.isCancellationRequested = false;
  s.deps.stat = async () => ({ type: 1 });
  await s.run(s.uri, token);
  assert.strictEqual(s.log.launch.length, 1);
});

test('他者がパネルを先に閉じたら起動しない', async () => {
  let resolveStat;
  const s = setup({ stat: () => new Promise((r) => { resolveStat = r; }) });
  const p = s.run();
  await new Promise((r) => setImmediate(r));
  s.panel.dispose();
  resolveStat({ type: 1 });
  await p;
  assert.strictEqual(s.log.launch.length, 0);
  assert.deepStrictEqual([s.log.info, s.log.error, s.log.open], [[], [], []]);
});

test('パネルがアクティブでなければ起動しない（静かに閉じるだけ）', async () => {
  const s = setup();
  s.panel.active = false;
  await s.run();
  assert.strictEqual(s.log.launch.length, 0);
  assert.deepStrictEqual([s.log.info, s.log.error, s.log.open], [[], [], []]);
  assert.strictEqual(s.panel.disposed, 1);
});

test('ウィンドウ間ガード: 共有側で直近起動済みなら起動せず info 通知', async () => {
  const s = setup({ sharedGuard: { claim: async () => 'recent', commit() {}, release: async () => {} } });
  await s.run();
  assert.strictEqual(s.log.launch.length, 0);
  assert.strictEqual(s.log.info.length, 1);
  assert.strictEqual(s.log.open.length, 0);
});

test('起動前に共有ガードを確保し、起動失敗時は解放する', async () => {
  const s = setup();
  await s.run();
  assert.deepStrictEqual(s.log.shared, ['C:\\日本語\\a b.xlsx']);
  assert.deepStrictEqual(s.log.released, []);
  const f = setup({ launch: async () => { throw new Error('x'); } });
  await f.run();
  assert.deepStrictEqual(f.log.shared, ['C:\\日本語\\a b.xlsx']);
  assert.deepStrictEqual(f.log.released, ['C:\\日本語\\a b.xlsx']);
});

test('タブは、起動と共有領域の更新を待たずに先に閉じる', async () => {
  let releaseClaim;
  const events = [];
  const s = setup({
    sharedGuard: { claim: () => new Promise((r) => { events.push('claim-start'); releaseClaim = () => r('ok'); }), commit() {}, release: async () => {} },
    launch: async () => { events.push('launch'); },
  });
  const orig = s.panel.dispose;
  s.panel.dispose = function () { events.push('dispose'); orig.call(this); };
  const p = s.run();
  await new Promise((r) => setImmediate(r));
  assert.deepStrictEqual(events, ['dispose', 'claim-start']);
  releaseClaim();
  await p;
  assert.deepStrictEqual(events, ['dispose', 'claim-start', 'launch']);
});

test('共有領域に保存できないときは起動せず、エラー通知のみ（開き直さない）', async () => {
  for (const claim of [async () => { throw new Error('quota'); }, () => { throw new Error('sync'); }]) {
    const s = setup({ sharedGuard: { claim, commit() {}, release: async () => {} } });
    await s.run();
    assert.strictEqual(s.log.launch.length, 0);
    assert.strictEqual(s.log.error.length, 1);
    assert.match(s.log.error[0], /ファイルを開きませんでした/);
    assert.deepStrictEqual([s.log.info, s.log.open], [[], []]);
    assert.strictEqual(s.panel.disposed, 1);
  }
});

test('共有領域の確保は起動より前（確保後に launch）', async () => {
  const order = [];
  const s = setup({
    sharedGuard: { claim: async () => { order.push('claim'); return 'ok'; }, commit() {}, release: async () => {} },
    launch: async () => { order.push('launch'); },
  });
  await s.run();
  assert.deepStrictEqual(order, ['claim', 'launch']);
});

test('放棄後は stat 失敗でも通知も開き直しもしない', async () => {
  let rejectStat;
  const s = setup({ stat: () => new Promise((_, rej) => { rejectStat = rej; }) });
  const token = { isCancellationRequested: false };
  const p = s.run(s.uri, token);
  await new Promise((r) => setImmediate(r));
  token.isCancellationRequested = true;
  rejectStat(new Error('ENOENT'));
  await p;
  assert.deepStrictEqual([s.log.info, s.log.error, s.log.open, s.log.launch], [[], [], [], []]);
  assert.strictEqual(s.panel.disposed, 1);
});

test('パネルが閉じられた後の realpath 失敗・ネットワーク判定も無言', async () => {
  for (const settle of [(rej) => rej(new Error('ENOENT')), (_, res) => res('\\\\srv\\s\\a.xlsx')]) {
    let fn;
    const s = setup({ realpath: () => new Promise((res, rej) => { fn = () => settle(rej, res); }) });
    const p = s.run();
    await new Promise((r) => setImmediate(r));
    s.panel.dispose();
    fn();
    await p;
    assert.deepStrictEqual([s.log.info, s.log.error, s.log.open, s.log.launch], [[], [], [], []]);
  }
});

test('非アクティブなら検証失敗も無言', async () => {
  const s = setup({ getAllowed: () => [] });
  s.panel.active = false;
  await s.run();
  assert.deepStrictEqual([s.log.info, s.log.error, s.log.open], [[], [], []]);
});

test('実体パスがローカルならリンク経由でも起動、UNC やドライブ外は拒否して開き直す', async () => {
  const ok = setup({ realpath: async () => 'D:\\real\\a.xlsx' });
  await ok.run();
  assert.strictEqual(ok.log.launch.length, 1);
  assert.deepStrictEqual(ok.log.launch, ['C:\\日本語\\a b.xlsx']);
  for (const real of ['\\\\srv\\share\\a.xlsx', '\\\\?\\UNC\\srv\\share\\a.xlsx', '\\\\?\\C:\\a.xlsx', 'relative']) {
    const s = setup({ realpath: async () => real });
    await s.run();
    assert.strictEqual(s.log.launch.length, 0, real);
    assert.strictEqual(s.log.open.length, 1, real);
    assert.match(s.log.error[0], /ネットワーク上のファイル/);
  }
});

test('realpath 失敗は見つからない扱いで開き直す', async () => {
  const s = setup({ realpath: async () => { throw new Error('ENOENT'); } });
  await s.run();
  assert.strictEqual(s.log.launch.length, 0);
  assert.strictEqual(s.log.open.length, 1);
});

test('共有ガード(globalState): 確保・窓・上限・取り消し・競合', async () => {
  let t = 1000;
  let n = 0;
  const store = new Map();
  const storage = { get: (k, d) => store.get(k) ?? d, update: async (k, v) => { store.set(k, v); } };
  const g = createSharedGuard(storage, () => t, () => 'id' + n++);
  assert.strictEqual(await g.claim('C:\\A.pdf'), 'ok');
  assert.strictEqual(await g.claim('c:\\a.PDF'), 'recent');
  t += 4999;
  assert.strictEqual(await g.claim('c:\\a.pdf'), 'recent');
  t += 1;
  assert.strictEqual(await g.claim('c:\\a.pdf'), 'ok');
  // 取り消し
  await g.release('c:\\a.pdf');
  assert.strictEqual(store.get('externalOpener.recentLaunches')['c:\\a.pdf'], undefined);
  assert.strictEqual(await g.claim('c:\\a.pdf'), 'ok');
  // 期限切れの削除
  t += 5000;
  assert.strictEqual(await g.claim('C:\\B.pdf'), 'ok');
  assert.deepStrictEqual(Object.keys(store.get('externalOpener.recentLaunches')), ['c:\\b.pdf']);
  // 上限
  for (let i = 0; i < 80; i++) await g.claim('C:\\f' + i + '.pdf');
  assert.ok(Object.keys(store.get('externalOpener.recentLaunches')).length <= 50);
});

test('共有ガード: 書き込み直後に他ウィンドウの確保で上書きされていたら recent', async () => {
  const store = new Map();
  const storage = {
    get: (k, d) => store.get(k) ?? d,
    update: async (k, v) => { store.set(k, { ...v, 'c:\\a.pdf': { at: 1000, id: 'other' } }); },
  };
  const g = createSharedGuard(storage, () => 1000, () => 'mine');
  assert.strictEqual(await g.claim('C:\\a.pdf'), 'recent');
  // 他者の確保は release で消さない
  await g.release('C:\\a.pdf');
  assert.strictEqual(store.get('externalOpener.recentLaunches')['c:\\a.pdf'].id, 'other');
});

test('共有ガード: 書き込み後の読み直しで記録が見つからなければ確認失敗として reject', async () => {
  const g = createSharedGuard({ get: (k, d) => d, update: async () => {} }, () => 1000, () => 'mine');
  await assert.rejects(g.claim('C:\\a.pdf'), /確認できませんでした/);
  assert.strictEqual(g.pendingCount, 0);
  // 期限切れの他者の記録だけが残っていた場合も確認失敗
  const stale = createSharedGuard({
    get: (k, d) => (k === 'externalOpener.recentLaunches' ? { 'c:\\a.pdf': { at: 1000 - WINDOW_MS, id: 'other' } } : d),
    update: async () => {},
  }, () => 1000, () => 'mine');
  await assert.rejects(stale.claim('C:\\a.pdf'), /確認できませんでした/);
});

test('共有ガード: 未来時刻の記録は有効とみなさない（時計の巻き戻り）', async () => {
  // 書き込み前に未来時刻の記録があっても重複扱いせず、確保できる
  const store = new Map([['externalOpener.recentLaunches', { 'c:\\a.pdf': { at: 1000 + 10000, id: 'other' } }]]);
  const g = createSharedGuard({ get: (k, d) => store.get(k) ?? d, update: async (k, v) => { store.set(k, v); } }, () => 1000, () => 'mine');
  assert.strictEqual(await g.claim('C:\\a.pdf'), 'ok');
  assert.strictEqual(store.get('externalOpener.recentLaunches')['c:\\a.pdf'].id, 'mine');
  // 読み直しで未来時刻の他者の記録しか見つからなければ確認失敗
  let written = false;
  const future = createSharedGuard({
    get: (k, d) => (k === 'externalOpener.recentLaunches' && written ? { 'c:\\a.pdf': { at: 1000 + 10000, id: 'other' } } : d),
    update: async () => { written = true; },
  }, () => 1000, () => 'mine');
  await assert.rejects(future.claim('C:\\a.pdf'), /確認できませんでした/);
  assert.strictEqual(future.pendingCount, 0);
});

test('共有ガード: update の失敗・get の例外は claim が reject する', async () => {
  const bad = createSharedGuard({ get: (k, d) => d, update: async () => { throw new Error('u'); } }, () => 1, () => 'i');
  await assert.rejects(bad.claim('C:\\a.pdf'), /u/);
  assert.strictEqual(bad.pendingCount, 0);
  const bad2 = createSharedGuard({ get: () => { throw new Error('g'); }, update: async () => {} }, () => 1, () => 'i');
  await assert.rejects(bad2.claim('C:\\a.pdf'), /g/);
  // 書き込み後の読み直しで例外
  let n = 0;
  const bad3 = createSharedGuard({ get: (k, d) => { if (n++ >= 2) throw new Error('r'); return d; }, update: async () => {} }, () => 1, () => 'i');
  await assert.rejects(bad3.claim('C:\\a.pdf'), /r/);
  assert.strictEqual(bad3.pendingCount, 0);
});

test('共有ガード: 所有の控えは成功・recent・失敗のどれでも増え続けない', async () => {
  let t = 0;
  let n = 0;
  const store = new Map();
  const storage = { get: (k, d) => store.get(k) ?? d, update: async (k, v) => { store.set(k, v); } };
  const g = createSharedGuard(storage, () => t, () => 'id' + n++);
  for (let i = 0; i < 300; i++) {
    t += 10000;
    const p = 'C:\\f' + i + '.pdf';
    assert.strictEqual(await g.claim(p), 'ok');
    assert.ok(g.pendingCount <= 1);
    if (i % 3 === 0) g.commit(p);
    else if (i % 3 === 1) await g.release(p);
    else { assert.strictEqual(await g.claim(p), 'recent'); g.commit(p); }
  }
  assert.ok(g.pendingCount <= 100, 'size ' + g.pendingCount);
  assert.strictEqual(g.pendingCount, 0);
});

test('起動成功時は控えを捨てる（commit）', async () => {
  let committed = 0;
  const s = setup({ sharedGuard: { claim: async () => 'ok', commit: () => { committed++; }, release: async () => {} } });
  await s.run();
  assert.strictEqual(committed, 1);
});
