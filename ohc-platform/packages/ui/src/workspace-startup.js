// This entry must stay independent of React and the application download.
const connectionFailure = error => /failed to fetch dynamically imported module|error loading dynamically imported module|importing a module script failed|unable to preload css|loading (?:css )?chunk|chunkloaderror/i.test(error?.message || '');

export async function startWorkspace({
  load, root = document.getElementById('root'),
  storage = () => window.sessionStorage, reload = () => window.location.reload(),
  now = () => Date.now(), retryKey = `itrosh:startup-retry:${window.location.pathname}`,
}) {
  root.querySelector('.workspace-startup-reload')?.setAttribute('href', window.location.href);
  const show = (title, message) => {
    const heading = root.querySelector('[data-startup-title]');
    const status = root.querySelector('[data-startup-status]');
    if (heading) heading.textContent = title;
    if (status) status.textContent = message;
  };
  const slow = setTimeout(() => show('Opening your workspace', 'The connection is taking longer than usual. You can reload to try again.'), 8000);
  let mounting = false;
  try {
    const application = await load();
    mounting = true;
    application.mountWorkspace(root, () => {
      clearTimeout(slow);
      root.dataset.workspaceState = 'ready';
      document.body.classList.remove('app-starting');
      try { storage().removeItem(retryKey); } catch { /* Private browsing can disable storage. */ }
    });
  } catch (error) {
    clearTimeout(slow);
    root.dataset.workspaceState = 'unavailable';
    // Retry only a failed application GET before any form can be mounted.
    // Never refresh an active consultation, a save, or a user's unsaved form.
    if (!mounting && connectionFailure(error)) {
      try {
        const previous = Number(storage().getItem(retryKey));
        if (!previous || now() - previous > 60000) {
          storage().setItem(retryKey, String(now()));
          show('Reconnecting to your workspace', 'Please wait while we try the connection once more.');
          reload();
          return;
        }
      } catch { /* Keep a visible manual recovery when storage is unavailable. */ }
    }
    show('Workspace unavailable', 'Check your connection, then reload this workspace.');
  }
}
