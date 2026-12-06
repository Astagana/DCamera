/* Penyimpanan lokal (IndexedDB) dengan cadangan di memori bila IndexedDB diblokir (mis. mode privat). */
const CamDB = (() => {
  let dbPromise = null;
  let mem = null;
  let memId = 1;

  function open() {
    if (dbPromise) return dbPromise;
    dbPromise = new Promise((resolve, reject) => {
      if (!('indexedDB' in window)) return reject(new Error('no-idb'));
      let req;
      try { req = indexedDB.open('kamera-live', 1); } catch (e) { return reject(e); }
      req.onupgradeneeded = () => {
        req.result.createObjectStore('items', { keyPath: 'id', autoIncrement: true });
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
      req.onblocked = () => reject(new Error('blocked'));
    }).catch(() => { mem = []; return null; });
    return dbPromise;
  }

  async function run(mode, fn) {
    const db = await open();
    if (!db) return null;
    return new Promise((resolve, reject) => {
      const t = db.transaction('items', mode);
      const rq = fn(t.objectStore('items'));
      t.oncomplete = () => resolve(rq ? rq.result : undefined);
      t.onerror = () => reject(t.error);
      t.onabort = () => reject(t.error);
    });
  }

  return {
    async add(item) {
      const db = await open();
      if (!db) { item.id = memId++; mem.push(item); return item.id; }
      return run('readwrite', s => s.add(item));
    },
    async get(id) {
      const db = await open();
      if (!db) return mem.find(i => i.id === id);
      return run('readonly', s => s.get(id));
    },
    async del(id) {
      const db = await open();
      if (!db) { mem = mem.filter(i => i.id !== id); return; }
      return run('readwrite', s => s.delete(id));
    },
    async all() {
      const db = await open();
      const list = db ? await run('readonly', s => s.getAll()) : mem.slice();
      return (list || []).sort((a, b) => b.created - a.created);
    }
  };
})();
