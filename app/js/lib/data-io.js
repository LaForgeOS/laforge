/* ═══════════════════════════════════════════════════════════════════
   Data Import / Export
   Backup and restore this device's La Forge data (chats, settings) as JSON:
   the signed-in account's chats and notes, and the settings. What belongs
   to the device itself, or to another account on it, stays out of a file
   and is never written from one.
═══════════════════════════════════════════════════════════════════ */

const DataIO = (() => {
  const PREFIX_KEYS = ['nice-', 'ns-'];
  // The signed-in session (supabase.js storageKey) never leaves the device:
  // it holds a live refresh token. Import skips it too.
  const _session = (key) => key === 'nice-auth' || key.startsWith('nice-auth-');
  // Code's saved conversations stay on the computer too, and what is typed
  // in its prompt box: they hold command output and the paths of folders
  // on its disk (CodeSessions). So does a chat message typed and not sent
  // (Utils.KEYS.chatUnsent, every account's).
  const _local = (key) => key === Utils.KEYS.codeSessions || key === Utils.KEYS.codeDrafts || key.startsWith('nice-chat-unsent-');
  // This device's own records, which mean nothing (or harm) anywhere else,
  // and which no file may write here:
  //  - the Remote pairs (lib/remote.js): each holds the key that lets a
  //    phone send messages to Code on this computer;
  //  - what ChatSync last synced, and its switch (Utils.KEYS.chatSync):
  //    sync is turned on on each device, and a record that does not match
  //    the chats beside it makes the next round delete or roll back chats;
  //  - the log of what was done here, by every account that used the device;
  //  - when the device was last used and how its session ends (IdleTimeout);
  //  - connectors' tool lists, which come from each service again, and the
  //    room held back (Utils.holdRoom).
  const _device = (key) => key === 'nice-remote-pairs' || key.startsWith('nice-chat-sync-')
    || key === Utils.KEYS.auditLog || key === Utils.KEYS.lastActive || key === Utils.KEYS.ephemeralSession
    || key.startsWith('nice-mcp-defs-') || key === Utils.KEYS.room;
  // Kept per account (ChatStore, MemoryStore, ChatSchedules): a shared
  // computer never shows one person's chats to another, so a file holds
  // the signed-in account's only (the signed-out record's when nobody is
  // signed in), and an import writes no other account's.
  const ACCOUNT_KEYS = ['nice-chats-', 'nice-chat-drafts-', 'nice-memory-', 'nice-schedule-runs-', 'nice-avatar-url-'];
  const _userId = () => { const u = State.get('user'); return (u && u.id) || null; };
  const _others = (key) => { const p = ACCOUNT_KEYS.find(x => key.startsWith(x)); return !!p && key !== p + (_userId() || 'guest'); };
  const STATE_KEYS = ['notifications'];
  const _portable = (key) => !_session(key) && !_local(key) && !_device(key) && !_others(key) && PREFIX_KEYS.some(p => key.startsWith(p));

  /**
   * Export all NICE data as a JSON file. Resolves once it is saved, or the
   * user chose not to keep it.
   */
  async function exportData() {
    const lsData = {};
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (_portable(key)) {
        lsData[key] = localStorage.getItem(key);
      }
    }
    // The chats as they are on the screen: with storage full, the newest
    // are in memory only, and those are the ones a backup is for.
    if (typeof ChatStore !== 'undefined' && ChatStore.unsaved()) lsData[Utils.KEYS.chats(_userId())] = ChatStore.exportRecord();

    const stateData = {};
    STATE_KEYS.forEach(k => {
      const val = State.get(k);
      if (val !== undefined && val !== null) stateData[k] = val;
    });

    const user = State.get('user');
    const envelope = {
      version: '1.0',
      app: 'La Forge',
      exportDate: new Date().toISOString(),
      userEmail: user?.email || null,
      localStorage: lsData,
      stateData: stateData,
    };

    const blob = new Blob([JSON.stringify(envelope, null, 2)], { type: 'application/json' });
    const d = new Date();
    const name = `nice-export-${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}.json`;
    let note;
    try {
      if (!await Utils.saveFile(name, blob)) return;
      note = { title: 'Data exported', message: 'Your La Forge data has been saved to a file.', type: 'system' };
    } catch {
      note = { title: 'Could not export', message: 'The file could not be saved. Try again.', type: 'error' };
    }
    if (typeof Notify !== 'undefined') Notify.send(note);
  }

  /**
   * Import NICE data from a JSON file.
   * @param {File} file — JSON file from <input type="file">
   */
  // In the app's own notices: window.alert, like confirm, can be swallowed unseen.
  function _fail(message) {
    if (typeof Notify !== 'undefined') Notify.send({ title: 'Could not import', message, type: 'error' });
  }

  function importData(file) {
    if (!file) return;
    const reader = new FileReader();

    reader.onload = async (e) => {
      try {
        const envelope = JSON.parse(e.target.result);

        if (!envelope.version || !envelope.localStorage) {
          _fail('That file is not a La Forge export. It is missing required fields.');
          return;
        }

        const entries = Object.entries(envelope.localStorage).filter(([key]) => _portable(key));
        const date = envelope.exportDate ? new Date(envelope.exportDate).toLocaleDateString() : 'unknown';
        // Said as it is: the chats here are replaced, not added to; and
        // chats saved under another account stay out, as do the ones made
        // while signed out (for those there is no account to sign in to).
        const uid = _userId();
        const left = Object.keys(envelope.localStorage).filter(key => key.startsWith('nice-chats-') && _others(key));
        const guest = Utils.KEYS.chats(null);
        // Another account's, with no others in the file: they go into this
        // one, and the question says whose they were. Their account may be
        // gone, and then no other could take them.
        const theirs = left.filter(key => key !== guest);
        const taken = uid && theirs.length === 1 && !entries.some(([key]) => key === Utils.KEYS.chats(uid)) ? theirs[0].slice('nice-chats-'.length) : null;
        if (taken) {
          left.splice(left.indexOf(theirs[0]), 1);
          for (const name of [Utils.KEYS.chats, Utils.KEYS.memory]) {
            const val = envelope.localStorage[name(taken)];
            if (val !== undefined && !entries.some(([key]) => key === name(uid))) entries.push([name(uid), val]);
          }
        }
        const chats = entries.some(([key]) => key === Utils.KEYS.chats(uid));
        const notes = entries.some(([key]) => key === Utils.KEYS.memory(uid));
        const settings = entries.length - (chats ? 1 : 0);
        const syncing = typeof ChatSync !== 'undefined' && ChatSync.enabled();
        const message = (chats
          ? `From ${date}: this replaces the chats on this device with the ones in the file${taken ? `, saved under ${envelope.userEmail || 'another account'},` : ','} and restores ${settings} settings.`
            + (syncing ? ' Sync chats is on, so they are then merged with the chats in your account.' : '') + ' The page reloads after.'
          : `From ${date}: ${settings} settings will be restored, and the page reloads after.`)
          + (left.some(key => key !== guest)
            ? ' Chats in the file from another account are left out. To import them, sign in' + (uid || theirs.length > 1 ? ' to that account first.' : ' first.') : '')
          + (left.includes(guest)
            ? ' Chats in the file that were made while signed out are left out. To import them, sign out first.' : '');
        if (!await Confirm.ask({ title: 'Import La Forge data?', message, confirm: 'Import' })) return;
        // Signed out or switched while the question was up: the file was
        // sorted for the account that asked.
        if (_userId() !== uid) return;

        const full = () => _fail(`This ${Utils.here()} is out of storage, so nothing was imported.`);
        // Chats or notes from a file are not the ones this device last
        // synced: ChatSync forgets what it synced first, so its next round
        // merges them with the account's. Left as it was, it would send
        // every chat the file lacks as deleted, to every device.
        if ((chats || notes) && typeof ChatSync !== 'undefined' && ChatSync.forget && !ChatSync.forget()) { full(); return; }

        // All of the file or none of it: out of room part way, what was
        // there is put back (what shrinks first, so each fits).
        const before = entries.map(([key]) => [key, localStorage.getItem(key)]);
        try {
          entries.forEach(([key, val]) => { localStorage.setItem(key, String(val)); });
        } catch (err) {
          before.map(([key, old]) => [key, old, (old || '').length - (localStorage.getItem(key) || '').length])
            .sort((a, b) => a[2] - b[2])
            .forEach(([key, old]) => {
              try { if (old === null) localStorage.removeItem(key); else localStorage.setItem(key, old); } catch { /* keeps the file's */ }
            });
          full();
          return;
        }

        // Restore State data: only what an export writes. A file does not
        // get to say who is signed in, or anything else the app holds.
        if (envelope.stateData && typeof envelope.stateData === 'object') {
          STATE_KEYS.forEach(key => {
            if (Object.prototype.hasOwnProperty.call(envelope.stateData, key)) State.set(key, envelope.stateData[key]);
          });
        }

        if (typeof Notify !== 'undefined') {
          Notify.send({ title: 'Data Imported', message: 'Reloading to apply changes...', type: 'system' });
        }

        // At once: until the page reloads, the app still holds the chats
        // it had, and its next save would put them back over the file's.
        api._reload();
      } catch (err) {
        _fail('The file could not be read: ' + err.message);
      }
    };

    reader.readAsText(file);
  }

  const api = { exportData, importData, _reload: () => location.reload() };
  return api;
})();
