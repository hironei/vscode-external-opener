'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { createGuard, WINDOW_MS } = require('../src/guard');

test('起動後 5 秒以内は recent、過ぎれば再び ok（大文字小文字無視）', () => {
  let t = 1000;
  const g = createGuard(() => t);
  assert.strictEqual(g.begin('C:\\A.xlsx'), 'ok');
  g.end('C:\\A.xlsx', true);
  t += WINDOW_MS - 1;
  assert.strictEqual(g.begin('c:\\a.XLSX'), 'recent');
  t += 1;
  assert.strictEqual(g.begin('C:\\a.xlsx'), 'ok');
});

test('同時実行中は in-flight、失敗時は記録されない', () => {
  const g = createGuard(() => 0);
  assert.strictEqual(g.begin('C:\\a.xlsx'), 'ok');
  assert.strictEqual(g.begin('C:\\a.xlsx'), 'in-flight');
  assert.strictEqual(g.begin('C:\\b.xlsx'), 'ok');
  g.end('C:\\a.xlsx', false);
  assert.strictEqual(g.begin('C:\\a.xlsx'), 'ok');
});

test('古いエントリは呼び出しごとに削除される', () => {
  let t = 0;
  const g = createGuard(() => t);
  for (let i = 0; i < 5; i++) { g.begin(`C:\\${i}.pdf`); g.end(`C:\\${i}.pdf`, true); }
  t = WINDOW_MS;
  assert.strictEqual(g.begin('C:\\0.pdf'), 'ok');
  assert.strictEqual(g.begin('C:\\1.pdf'), 'ok');
});

test('clear で全消去', () => {
  const g = createGuard(() => 0);
  g.begin('C:\\a.pdf');
  g.end('C:\\a.pdf', true);
  g.begin('C:\\b.pdf');
  g.clear();
  assert.strictEqual(g.begin('C:\\a.pdf'), 'ok');
  assert.strictEqual(g.begin('C:\\b.pdf'), 'ok');
});
