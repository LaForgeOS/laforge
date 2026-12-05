/* ═══════════════════════════════════════════════════════════════════
   Data Import / Export
   Backup and restore this device's La Forge data (chats, settings) as JSON.
═══════════════════════════════════════════════════════════════════ */

const DataIO = (() => {
  const PREFIX_KEYS = ['nice-', 'ns-'];
  // The signed-in session (supabase.js storageKey) never leaves the device:
  // it holds a live refresh token. Import skips it too.
  const _session = (key) => key === 'nice-auth' || key.startsWith('nice-auth-');
  // Code's saved conversations stay on the computer too, and what is typed
  // in its prompt box: they hold command output and the paths of folders
  // on its disk (CodeSessions).
  const _local = (key) => key === Utils.KEYS.codeSessions || key === Utils.KEYS.codeDrafts;
  const STATE_KEYS = ['notifications'];
  const _portable = (key) => !_session(key) && !_local(key) && PREFIX_KEYS.some(p => key.startsWith(p));

  /**
   * Export all NICE data as a downloadable JSON file.
   */
  function exportData() {
    const lsData = {};
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (_portable(key)) {
        lsData[key] = localStorage.getItem(key);
      }
    }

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
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    const d = new Date();
    a.href = url;
    a.download = `nice-export-${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}.json`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);

    if (typeof Notify !== 'undefined') {
      Notify.send({ title: 'Data Exported', message: 'Your La Forge data has been downloaded.', type: 'system' });
    }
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
        const count = entries.length;
        const date = envelope.exportDate ? new Date(envelope.exportDate).toLocaleDateString() : 'unknown';
        if (!await Confirm.ask({ title: 'Import La Forge data?', message: `From ${date}: ${count} settings will be restored, and the page reloads after.`, confirm: 'Import' })) return;

        // Restore localStorage
        entries.forEach(([key, val]) => {
          localStorage.setItem(key, String(val));
        });

        // Restore State data
        if (envelope.stateData) {
          Object.entries(envelope.stateData).forEach(([key, val]) => {
            State.set(key, val);
          });
        }

        if (typeof Notify !== 'undefined') {
          Notify.send({ title: 'Data Imported', message: 'Reloading to apply changes...', type: 'system' });
        }

        setTimeout(() => location.reload(), 500);
      } catch (err) {
        _fail('The file could not be read: ' + err.message);
      }
    };

    reader.readAsText(file);
  }

  return { exportData, importData };
})();
