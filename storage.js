(function () {
  const VAULT_URL = 'https://cdn.jsdelivr.net/gh/bobydob/main@main/storage.svg';
  const UNITY_HASH_RE = /^(\/idbfs\/)[a-f0-9]{32}(\/.*)?$/i;

  function detectGameId() {
    if (window.C6X_GAME_ID) return String(window.C6X_GAME_ID);
    const scripts = document.scripts;
    for (let i = 0; i < scripts.length; i++) {
      const txt = scripts[i].textContent;
      if (!txt) continue;
      const m = txt.match(/\b(?:gameId|hru)\s*:\s*['"]([^'"]+)['"]/);
      if (m) return m[1];
    }
    return location.pathname.replace(/[^a-z0-9_-]/gi, '_');
  }

  const GAME_ID = detectGameId();

  function md5(str) {
    const s = unescape(encodeURIComponent(str));
    const n = s.length;
    const words = [];
    for (let i = 0; i < n; i++) {
      words[i >> 2] |= s.charCodeAt(i) << ((i % 4) << 3);
    }
    words[n >> 2] |= 0x80 << ((n % 4) << 3);
    const len = (((n + 8) >> 6) + 1) << 4;
    words[len - 2] = n << 3;
    words[len - 1] = n >>> 29;

    const K = new Int32Array(64);
    for (let i = 0; i < 64; i++) {
      K[i] = Math.floor(Math.abs(Math.sin(i + 1)) * 4294967296) | 0;
    }
    const S = [
      7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22,
      5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20,
      4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23,
      6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21
    ];

    let a = 0x67452301, b = 0xefcdab89, c = 0x98badcfe, d = 0x10325476;
    for (let i = 0; i < len; i += 16) {
      let oa = a, ob = b, oc = c, od = d;
      for (let j = 0; j < 64; j++) {
        let f, g;
        if (j < 16) { f = (b & c) | (~b & d); g = j; }
        else if (j < 32) { f = (d & b) | (~d & c); g = (5 * j + 1) % 16; }
        else if (j < 48) { f = b ^ c ^ d; g = (3 * j + 5) % 16; }
        else { f = c ^ (b | ~d); g = (7 * j) % 16; }
        const tmp = d;
        d = c;
        c = b;
        const x = (a + f + K[j] + (words[i + g] | 0)) | 0;
        b = (b + ((x << S[j]) | (x >>> (32 - S[j])))) | 0;
        a = tmp;
      }
      a = (a + oa) | 0;
      b = (b + ob) | 0;
      c = (c + oc) | 0;
      d = (d + od) | 0;
    }

    const hex = [];
    [a, b, c, d].forEach((w) => {
      for (let i = 0; i < 4; i++) {
        hex.push(((w >>> (i << 3)) & 0xff).toString(16).padStart(2, '0'));
      }
    });
    return hex.join('');
  }

  let state = { ls: {}, idb: {} };
  let vaultWin = null;
  let saveTimer = null;

  function flushSave() {
    clearTimeout(saveTimer);
    if (vaultWin) {
      vaultWin.postMessage({ __c6x: 1, type: 'SAVE', gameId: GAME_ID, payload: state }, '*');
    }
  }

  function scheduleSave() {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(flushSave, 250);
  }

  window.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') flushSave();
  });
  window.addEventListener('pagehide', flushSave);

  const origSet = Storage.prototype.setItem;
  const origRemove = Storage.prototype.removeItem;
  const origClear = Storage.prototype.clear;

  Storage.prototype.setItem = function (k, v) {
    origSet.call(this, k, v);
    if (this === window.localStorage) {
      state.ls[k] = String(v);
      scheduleSave();
    }
  };

  Storage.prototype.removeItem = function (k) {
    origRemove.call(this, k);
    if (this === window.localStorage) {
      delete state.ls[k];
      scheduleSave();
    }
  };

  Storage.prototype.clear = function () {
    origClear.call(this);
    if (this === window.localStorage) {
      state.ls = {};
      scheduleSave();
    }
  };

  function normalizeKey(dbName, key) {
    if (dbName === '/idbfs' && typeof key === 'string') {
      const m = key.match(UNITY_HASH_RE);
      if (m) return m[1] + '__HASH__' + (m[2] || '');
    }
    return key;
  }

  const origPut = IDBObjectStore.prototype.put;
  const origAdd = IDBObjectStore.prototype.add;
  const origDel = IDBObjectStore.prototype.delete;
  const origIdbClear = IDBObjectStore.prototype.clear;

  function recordIdb(store, val, key) {
    const dbName = store.transaction.db.name;
    const storeName = store.name;
    const rawKey = key !== undefined ? key : (store.keyPath && val ? val[store.keyPath] : null);
    if (rawKey == null) return;
    const normKey = normalizeKey(dbName, rawKey);
    state.idb[dbName] = state.idb[dbName] || {};
    state.idb[dbName][storeName] = state.idb[dbName][storeName] || {};
    state.idb[dbName][storeName][normKey] = val;
    scheduleSave();
  }

  IDBObjectStore.prototype.put = function (val, key) {
    recordIdb(this, val, key);
    return origPut.apply(this, arguments);
  };

  IDBObjectStore.prototype.add = function (val, key) {
    recordIdb(this, val, key);
    return origAdd.apply(this, arguments);
  };

  IDBObjectStore.prototype.delete = function (key) {
    const dbName = this.transaction.db.name;
    const normKey = normalizeKey(dbName, key);
    if (state.idb[dbName]?.[this.name]) {
      delete state.idb[dbName][this.name][normKey];
      scheduleSave();
    }
    return origDel.apply(this, arguments);
  };

  IDBObjectStore.prototype.clear = function () {
    const dbName = this.transaction.db.name;
    if (state.idb[dbName]?.[this.name]) {
      state.idb[dbName][this.name] = {};
      scheduleSave();
    }
    return origIdbClear.apply(this, arguments);
  };

  async function restoreIdb(idbDump) {
    const hashes = Array.from(new Set([
      md5(location.origin + location.pathname),
      md5(location.pathname),
      md5(location.href)
    ]));

    for (const [dbName, stores] of Object.entries(idbDump || {})) {
      const dbVer = dbName === '/idbfs' ? 21 : undefined;
      await new Promise((resolve) => {
        const req = dbVer ? indexedDB.open(dbName, dbVer) : indexedDB.open(dbName);
        req.onupgradeneeded = () => {
          for (const sName of Object.keys(stores)) {
            if (!req.result.objectStoreNames.contains(sName)) {
              req.result.createObjectStore(sName);
            }
          }
        };
        req.onsuccess = () => {
          const db = req.result;
          const valid = Object.keys(stores).filter((s) => db.objectStoreNames.contains(s));
          if (!valid.length) { db.close(); return resolve(); }
          const tx = db.transaction(valid, 'readwrite');
          for (const sName of valid) {
            const st = tx.objectStore(sName);
            for (const [k, v] of Object.entries(stores[sName])) {
              if (dbName === '/idbfs' && typeof k === 'string' && k.includes('__HASH__')) {
                for (const h of hashes) {
                  origPut.call(st, v, k.replace('__HASH__', h));
                }
              } else if (st.keyPath) {
                origPut.call(st, v);
              } else {
                origPut.call(st, v, k);
              }
            }
          }
          tx.oncomplete = () => { db.close(); resolve(); };
          tx.onerror = () => { db.close(); resolve(); };
        };
        req.onerror = () => resolve();
      });
    }
  }

  const readyPromise = new Promise((resolve) => {
    const reqId = Math.random().toString(36).slice(2);
    const timer = setTimeout(resolve, 600);

    window.addEventListener('message', async function onMsg(e) {
      if (!e.data || e.data.__c6x !== 1 || e.data.reqId !== reqId) return;
      window.removeEventListener('message', onMsg);
      clearTimeout(timer);

      if (e.data.data) {
        state = { ls: e.data.data.ls || {}, idb: e.data.data.idb || {} };
        for (const [k, v] of Object.entries(state.ls)) {
          origSet.call(window.localStorage, k, v);
        }
        await restoreIdb(state.idb);
      }
      resolve();
    });

    const mount = () => {
      const iframe = document.createElement('iframe');
      iframe.style.cssText = 'position:fixed;width:0;height:0;border:0;visibility:hidden;pointer-events:none';
      iframe.onload = () => {
        vaultWin = iframe.contentWindow;
        vaultWin.postMessage({ __c6x: 1, type: 'LOAD', gameId: GAME_ID, reqId }, '*');
      };
      iframe.src = VAULT_URL;
      document.body.appendChild(iframe);
    };

    if (document.body) mount();
    else document.addEventListener('DOMContentLoaded', mount);
  });

  window.C6X_READY = (cb) => readyPromise.then(cb);
})();