// 端末内の保存場所（IndexedDB）の薄い窓口。
const NAME = 'kyokasho', VERSION = 2;
let opening = null;

function open() {
  opening ??= new Promise((ok, ng) => {
    const r = indexedDB.open(NAME, VERSION);
    r.onupgradeneeded = (e) => { // 版を上げるときは、下に if を足す（それまでのデータは消さない）
      const d = r.result;
      if (e.oldVersion < 1) {
        d.createObjectStore('books', { keyPath: 'id' });
        d.createObjectStore('chapters', { keyPath: 'id' }).createIndex('book', 'bookId');
        const p = d.createObjectStore('pages', { keyPath: 'id' });
        p.createIndex('chapter', 'chapterId');
        p.createIndex('status', 'status');
        p.createIndex('src', 'srcId');
        d.createObjectStore('blobs');
        d.createObjectStore('kv');
      }
      const pages = r.transaction.objectStore('pages');
      if (!pages.indexNames.contains('ocr')) pages.createIndex('ocr', 'ocr');
    };
    r.onsuccess = () => {
      const d = r.result;
      d.onclose = () => { opening = null; };
      d.onversionchange = () => { d.close(); opening = null; };
      ok(d);
    };
    r.onerror = () => { opening = null; ng(r.error); };
    r.onblocked = () => ng(new Error('別の画面でアプリが開いています。閉じてからやり直してください'));
  });
  return opening;
}

const wrap = (req) => new Promise((ok, ng) => { req.onsuccess = () => ok(req.result); req.onerror = () => ng(req.error); });

/** まとめて読み書きする。fn の中で失敗したら、すべて元に戻る（中途半端に保存されない） */
export async function tx(stores, mode, fn) {
  for (let attempt = 0; ; attempt++) {
    let t;
    try {
      t = (await open()).transaction(stores, mode, mode === 'readwrite' ? { durability: 'strict' } : undefined);
    } catch (e) {
      // iPhoneでは、アプリを裏に回したあと接続が切れていることがあるので、一度だけつなぎ直す
      if (attempt || e.name !== 'InvalidStateError') throw e;
      opening = null;
      continue;
    }
    const done = new Promise((ok, ng) => {
      t.oncomplete = () => ok();
      t.onerror = () => ng(t.error);
      t.onabort = () => ng(t.error || new Error('保存を中止しました'));
    });
    done.catch(() => {});
    const s = {};
    for (const n of [].concat(stores)) {
      const o = t.objectStore(n);
      s[n] = {
        get: (k) => wrap(o.get(k)), put: (v, k) => wrap(k === undefined ? o.put(v) : o.put(v, k)), del: (k) => wrap(o.delete(k)),
        all: () => wrap(o.getAll()), by: (i, k) => wrap(o.index(i).getAll(k)), count: (i, k) => wrap(o.index(i).count(k)),
        keys: () => wrap(o.getAllKeys()),
      };
    }
    let out;
    try { out = await fn(s); } catch (e) { try { t.abort(); } catch { /* 終了済み */ } throw e; }
    await done;
    return out;
  }
}

export const get = (store, key) => tx(store, 'readonly', (s) => s[store].get(key));
export const all = (store) => tx(store, 'readonly', (s) => s[store].all());
export const kvGet = (k) => get('kv', k);
export const kvSet = (k, v) => tx('kv', 'readwrite', (s) => s.kv.put(v, k));

export async function wipe() {
  const d = await open();
  d.close();
  opening = null;
  await new Promise((ok, ng) => { const r = indexedDB.deleteDatabase(NAME); r.onsuccess = ok; r.onerror = () => ng(r.error); r.onblocked = ok; });
}
