'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { checkRealPath, validate, normalizeAllowedExtensions, getExtension, BLOCKED_EXTENSIONS } = require('../src/policy');

const base = { scheme: 'file', remoteName: undefined, platform: 'win32', allowedRaw: ['xlsx', 'docx', 'pdf', 'txt'] };
const check = (fsPath, over = {}) => validate({ ...base, fsPath, ...over });

test('getExtension: 基本とエッジケース', () => {
  assert.deepStrictEqual(getExtension('C:\\a\\b.XLSX'), { ok: true, ext: 'xlsx' });
  assert.deepStrictEqual(getExtension('C:\\a\\b.tar.gz'), { ok: true, ext: 'gz' });
  assert.deepStrictEqual(getExtension('C:\\a.b\\noext'), { ok: true, ext: undefined });
  assert.deepStrictEqual(getExtension('C:\\a\\b.xlsx.'), { ok: false });
  assert.deepStrictEqual(getExtension('C:\\a\\b.xlsx '), { ok: false });
});

test('normalizeAllowedExtensions: 正規化と不正値の無視', () => {
  const set = normalizeAllowedExtensions([' .XLSX ', 'docx', '', '.', '..a', 'a b', 'x/y', 1, null, '-a', 'c++', 'a_b-c']);
  assert.deepStrictEqual([...set].sort(), ['-a', 'a b', 'a_b-c', 'c++', 'docx', 'xlsx']);
  assert.strictEqual(normalizeAllowedExtensions(undefined).size, 0);
  assert.strictEqual(normalizeAllowedExtensions('xlsx').size, 0);
});

test('許可された拡張子は通る（大文字小文字を区別しない）', () => {
  assert.deepStrictEqual(check('C:\\a\\b.xlsx'), { ok: true, ext: 'xlsx' });
  assert.strictEqual(check('C:\\a\\B.PDF').ok, true);
});

test('拡張子なし・未許可・末尾ドット/空白は拒否', () => {
  assert.strictEqual(check('C:\\a\\noext').code, 'no-extension');
  assert.strictEqual(check('C:\\a\\b.pptx').code, 'not-allowed');
  assert.strictEqual(check('C:\\a\\b.xlsx.').code, 'trailing');
  assert.strictEqual(check('C:\\a\\b.xlsx ').code, 'trailing');
  assert.strictEqual(check('C:\\a\\b.xlsx', { allowedRaw: undefined }).code, 'not-allowed');
});

test('拒否リストは許可リストより優先される', () => {
  for (const ext of BLOCKED_EXTENSIONS) {
    const r = check(`C:\\a\\b.${ext.toUpperCase()}`, { allowedRaw: [ext, '.' + ext] });
    assert.strictEqual(r.code, 'blocked', ext);
  }
  assert.ok(BLOCKED_EXTENSIONS.has('exe') && BLOCKED_EXTENSIONS.has('lnk') && BLOCKED_EXTENSIONS.has('ps1'));
});

test('scheme / remote / platform', () => {
  assert.strictEqual(check('C:\\a\\b.xlsx', { scheme: 'vscode-remote' }).code, 'scheme');
  assert.strictEqual(check('C:\\a\\b.xlsx', { remoteName: 'wsl' }).code, 'remote');
  assert.strictEqual(check('C:\\a\\b.xlsx', { platform: 'linux' }).code, 'platform');
});

test('危険なパス形式を拒否', () => {
  const bad = [
    '\\\\server\\share\\b.xlsx',
    '\\\\?\\C:\\a\\b.xlsx',
    '\\\\.\\C:\\a\\b.xlsx',
    'C:\\a\\b.xlsx:stream',
    'C:\\a\\b:s.xlsx',
    'C:\\a\\b\u0001.xlsx',
    'C:\\a\\b\n.xlsx',
    'C:\\a\\"b.xlsx',
    'C:b.xlsx',
    'a\\b.xlsx',
    '/a/b.xlsx',
  ];
  for (const p of bad) assert.strictEqual(check(p).code, 'path', JSON.stringify(p));
});

test('日本語・空白・特殊文字を含むパスは通る', () => {
  assert.strictEqual(check("C:\\Users\\テスト 太郎\\資料\\a b#%&,;'()[]!^=+~@{}.xlsx").ok, true);
  assert.strictEqual(check('D:\\日本語.docx').ok, true);
});

test('非 ASCII 拡張子: 許可リストと拡張子で同じ正規化を行う', () => {
  assert.strictEqual(check('C:\\a\\報告.文書', { allowedRaw: [' .文書 '] }).ok, true);
  assert.strictEqual(check('C:\\a\\x.ＤＯＣ', { allowedRaw: ['ｄｏｃ'] }).ok, true);
  // NFD と NFC の違いを吸収する
  assert.strictEqual(check('C:\\a\\x.caf\u00e9', { allowedRaw: ['cafe\u0301'] }).ok, true);
  assert.strictEqual(check('C:\\a\\x.文書', { allowedRaw: ['書'] }).code, 'not-allowed');
  assert.strictEqual(normalizeAllowedExtensions(['文書*', '', 'a.b', 'a:b', 'a\\b', 'a/b', 'a?b', 'a"b', 'a<b', 'a>b', 'a|b', 'a\u0001b', 'a\tb']).size, 0);
  assert.deepStrictEqual([...normalizeAllowedExtensions(['_x', '-x', 'a+b', '文書', '1!'])].sort(), ['-x', '1!', '_x', 'a+b', '文書']);
  // 拒否リストは非 ASCII の許可があっても優先
  assert.strictEqual(check('C:\\a\\x.EXE', { allowedRaw: ['exe', '文書'] }).code, 'blocked');
});

test('checkRealPath', () => {
  assert.strictEqual(checkRealPath('C:\\a\\b').ok, true);
  assert.strictEqual(checkRealPath('\\\\srv\\s\\b').ok, false);
  assert.strictEqual(checkRealPath('\\\\?\\UNC\\srv\\s').ok, false);
  assert.strictEqual(checkRealPath('x').ok, false);
});

test('許可リストの項目の内部の空白は可、前後の空白は除去。拡張子側も同じ形で比較', () => {
  assert.deepStrictEqual([...normalizeAllowedExtensions(['  my ext ', '文 書'])].sort(), ['my ext', '文 書']);
  assert.strictEqual(check('C:\\a\\a.my ext', { allowedRaw: [' .My Ext '] }).ok, true);
  assert.strictEqual(check('C:\\a\\a.my ext ', { allowedRaw: ['my ext'] }).code, 'trailing');
  assert.strictEqual(check('C:\\a\\a.my ext', { allowedRaw: ['myext'] }).code, 'not-allowed');
});
