// @ts-check
'use strict';

const WINDOW_MS = 5000;

/**
 * 同じパスの短時間の再起動と同時起動を防ぐ（メモリ上のみ・タイマーなし）。
 * @param {() => number} [now]
 */
function createGuard(now = Date.now) {
  /** @type {Map<string, number>} */
  const launched = new Map();
  /** @type {Set<string>} */
  const inFlight = new Set();

  /** @param {string} p */
  const key = (p) => p.toLowerCase();

  function prune() {
    const t = now();
    for (const [k, at] of launched) {
      if (t - at >= WINDOW_MS) launched.delete(k);
    }
  }

  return {
    /**
     * 起動前に呼ぶ。'ok' なら呼び出し側は必ず end() を呼ぶ。
     * @param {string} p
     * @returns {'ok' | 'recent' | 'in-flight'}
     */
    begin(p) {
      prune();
      const k = key(p);
      if (inFlight.has(k)) return 'in-flight';
      if (launched.has(k)) return 'recent';
      inFlight.add(k);
      return 'ok';
    },
    /**
     * @param {string} p
     * @param {boolean} wasLaunched 起動に成功したか
     */
    end(p, wasLaunched) {
      const k = key(p);
      inFlight.delete(k);
      if (wasLaunched) launched.set(k, now());
    },
    clear() {
      launched.clear();
      inFlight.clear();
    },
  };
}

const MAX_ENTRIES = 50;
const STORAGE_KEY = 'externalOpener.recentLaunches';

/** @typedef {{ at: number, id: string }} Claim */

/**
 * 複数の VS Code ウィンドウで共有される保存領域（globalState）による重複起動の防止。
 * 保存領域はロックではないため、同時に近いタイミングの競合を完全には排除できない。
 * @param {{ get: (key: string, fallback: Record<string, Claim>) => Record<string, Claim>, update: (key: string, value: Record<string, Claim>) => PromiseLike<void> }} storage
 * @param {() => number} [now]
 * @param {() => string} [newId]
 */
function createSharedGuard(storage, now = Date.now, newId = () => require('node:crypto').randomUUID()) {
  /** @type {Map<string, string>} */
  const mine = new Map();

  /** @returns {Record<string, Claim>} */
  function load() {
    const raw = storage.get(STORAGE_KEY, {});
    /** @type {Record<string, Claim>} */
    const result = {};
    if (raw && typeof raw === 'object') {
      for (const [k, v] of Object.entries(raw)) {
        if (v && typeof v.at === 'number' && typeof v.id === 'string') result[k] = v;
      }
    }
    return result;
  }

  /**
   * 有効な記録か。経過時間が 0 以上 WINDOW_MS 未満のものだけを有効とする
   * （時計が戻った場合などの未来時刻の記録は無効）。
   * @param {Claim | undefined} c
   */
  function isLive(c) {
    if (!c || typeof c.at !== 'number') return false;
    const d = now() - c.at;
    return d >= 0 && d < WINDOW_MS;
  }

  /** 期限切れを除き、上限内に収める。 @param {Record<string, Claim>} entries */
  function prune(entries) {
    const kept = Object.entries(entries)
      .filter(([, c]) => isLive(c))
      .sort((a, b) => a[1].at - b[1].at)
      .slice(-(MAX_ENTRIES - 1));
    return Object.fromEntries(kept);
  }

  return {
    /**
     * 起動の権利を確保する。直近に他の起動が確保済みなら 'recent'。
     * @param {string} p
     * @returns {Promise<'ok' | 'recent'>}
     */
    async claim(p) {
      const k = p.toLowerCase();
      const current = load()[k];
      if (isLive(current)) return 'recent';
      const id = newId();
      const next = prune(load());
      next[k] = { at: now(), id };
      mine.set(k, id);
      try {
        await storage.update(STORAGE_KEY, next);
        // 書き込み直後に読み直し、自分の確保が残っているか確認する。
        const stored = load()[k];
        if (stored?.id === id) return 'ok';
        mine.delete(k);
        // 他の起動の有効な記録があれば重複。有効な記録が見つからなければ確認失敗として扱う。
        if (isLive(stored)) return 'recent';
        throw new Error('保存した記録を読み直して確認できませんでした');
      } catch (e) {
        mine.delete(k);
        throw e;
      }
    },
    /**
     * 起動に成功したら、自分の確保の控えを捨てる（記録自体は窓の間だけ残す）。
     * @param {string} p
     */
    commit(p) {
      mine.delete(p.toLowerCase());
    },
    /** テスト用: 控えの数。 */
    get pendingCount() {
      return mine.size;
    },
    /**
     * 起動に失敗したときに、自分の確保を取り消す（ベストエフォート）。
     * @param {string} p
     */
    async release(p) {
      const k = p.toLowerCase();
      const id = mine.get(k);
      mine.delete(k);
      const entries = load();
      if (id === undefined || entries[k]?.id !== id) return;
      delete entries[k];
      await storage.update(STORAGE_KEY, entries);
    },
  };
}

module.exports = { WINDOW_MS, MAX_ENTRIES, STORAGE_KEY, createGuard, createSharedGuard };
