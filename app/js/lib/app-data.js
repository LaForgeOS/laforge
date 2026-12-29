/* Private to the host. The sandbox cannot name a store, open IndexedDB or
   ask to load a different database. A key binds one app version to its
   owner and chat (or one standalone deployment on its own origin). */
const AppData = (() => {
  const storeName = 'snapshots';
  const unavailable = 'Local database storage is unavailable. Allow site data and check free space on this device.';
  const stale = 'The saved database changed in another window or was reset. Reopen the app to load the latest copy.';

  async function digest(value) {
    const json = JSON.stringify(value, (_, v) => v && typeof v === 'object' && !Array.isArray(v)
      ? Object.fromEntries(Object.keys(v).sort().map(k => [k, v[k]])) : v);
    const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(json));
    return Array.from(new Uint8Array(hash), n => n.toString(16).padStart(2, '0')).join('');
  }

  async function key(files, packages, scope) {
    if (typeof scope !== 'string' || !scope.trim()) throw new Error('Choose a database owner for this app.');
    return await digest(scope) + ':' + await digest([files, packages || {}]);
  }

  function validate(bytes) {
    if (!(bytes instanceof Uint8Array) || bytes.length < 512 || bytes.length > 8 * 1024 * 1024 ||
        !Array.from('SQLite format 3\0').every((c, i) => bytes[i] === c.charCodeAt(0))) {
      throw new Error('Invalid SQLite data. Keep the database under 8 MiB.');
    }
  }

  // Compare and replace in a single transaction, including across tabs.
  // A reset keeps a fresh revision with no bytes so even an old window
  // which opened an empty database cannot resurrect its data after reset.
  function transaction(id, write) {
    return new Promise((resolve, reject) => {
      if (!/^[a-f0-9]{64}:[a-f0-9]{64}$/.test(id)) return reject(new Error('Invalid database key.'));
      let open, blocked = false;
      const fail = () => reject(new Error(unavailable));
      try { open = indexedDB.open('laforge-app-data', 1); }
      catch { return fail(); }
      open.onupgradeneeded = () => open.result.createObjectStore(storeName);
      open.onerror = fail;
      open.onblocked = () => { blocked = true; fail(); };
      open.onsuccess = () => {
        const db = open.result;
        if (blocked) return db.close();
        try {
          const tx = db.transaction(storeName, write ? 'readwrite' : 'readonly', { durability: 'strict' });
          const store = tx.objectStore(storeName);
          const get = store.get(id);
          // A guest chat can be claimed once, by the account that saved it.
          // Move its bytes and invalidate old guest writers in one transaction.
          const destination = write?.to && store.get(write.to);
          const last = destination || get;
          let result, error;
          tx.oncomplete = () => resolve(result);
          tx.onabort = () => error ? reject(error) : fail();
          last.onsuccess = () => {
            const row = get.result || { revision: null, bytes: null };
            if (!write) { result = row; return; }
            if (destination) {
              try {
                // Never overwrite an account's own data or a reset marker.
                if (row.bytes && !destination.result) store.put({ revision: crypto.randomUUID(), bytes: row.bytes }, write.to);
                store.put({ revision: crypto.randomUUID(), bytes: null }, id);
              } catch { tx.abort(); }
              return;
            }
            if (!write.reset && write.revision !== row.revision) {
              error = new Error(stale);
              tx.abort();
              return;
            }
            try {
              result = crypto.randomUUID();
              store.put({ revision: result, bytes: write.bytes }, id);
            } catch { tx.abort(); }
          };
        } catch { fail(); }
        finally { db.close(); }
      };
    });
  }

  async function attach(id, files, packages) {
    if (typeof id !== 'string' || !id.endsWith(':' + await digest([files, packages || {}])))
      throw new Error('This database belongs to a different version of the app.');
    const row = await transaction(id);
    if (row.bytes !== null) validate(row.bytes);
    let revision = row.revision;
    return {
      bytes: row.bytes,
      async save(bytes) {
        validate(bytes);
        revision = await transaction(id, { revision, bytes });
      },
    };
  }

  async function move(from, to) {
    if (typeof from !== 'string' || typeof to !== 'string' || from === to ||
        !/^[a-f0-9]{64}:[a-f0-9]{64}$/.test(to) || from.split(':')[1] !== to.split(':')[1])
      throw new Error('Cannot move data between app versions.');
    return transaction(from, { to });
  }

  return { key, attach, move, clear: id => transaction(id, { reset: true, bytes: null }) };
})();
if (typeof window !== 'undefined') window.AppData = AppData;
