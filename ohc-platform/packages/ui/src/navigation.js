export function navigate(url) {
  window.history.pushState({}, '', url);
  window.dispatchEvent(new PopStateEvent('popstate'));
}

// Preserve native links for new tabs, downloads, external URLs and fragment anchors.
export function internalLink(event) {
  if (event.defaultPrevented || event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
  const link = event.target.closest('a');
  if (!link || link.target || link.hasAttribute('download') || !link.getAttribute('href')?.startsWith('?')) return;
  event.preventDefault();
  navigate(link.href);
}

export function internalGetForm(event) {
  if (event.defaultPrevented || event.target.getAttribute('method')?.toLowerCase() !== 'get') return;
  event.preventDefault();
  const query = new URLSearchParams(new FormData(event.target));
  navigate(`${location.pathname}?${query}`);
}
