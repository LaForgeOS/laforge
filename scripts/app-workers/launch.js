// Static Pages entry point. The host controls the database identity and
// loads only pinned runtime assets. User code stays in the sandbox frame.
(async () => {
  const status = document.getElementById('status');
  try {
    const response = await fetch('./project.json', { credentials: 'omit', redirect: 'error', mode: 'same-origin' });
    if (!response.ok) throw new Error('Unable to load the published project.');
    const { files, packages } = await response.json();
    const storageKey = await AppData.key(files, packages, 'published');
    const mount = document.getElementById('app');
    const onStorage = (state, message) => {
      status.textContent = state === 'error' ? message : state === 'saving' ? 'Saving on this device…'
        : state === 'restored' ? 'Restored on this device' : state === 'saved' ? 'Saved on this device' : 'Local database · This browser only';
    };
    await AppRunner.open(files, { packages, mount, storageKey, onStorage });
  } catch (error) {
    status.setAttribute('role', 'alert');
    status.textContent = error.message || 'Could not open this app.';
  }
})();
