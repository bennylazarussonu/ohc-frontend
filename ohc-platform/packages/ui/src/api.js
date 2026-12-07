import { browserContextHeaders, warmBrowserContext } from './browser-context.js';
import { apiErrorMessage } from './user-messages.js';

export class ApiClient {
  constructor(audience, fetcher = (...args) => fetch(...args)) {
    this.base = `/api/v1/${audience}`;
    this.fetcher = fetcher;
    this.unauthorizedListeners = new Set();
    this.accessChangedListeners = new Set();
    this.brandingChangedListeners = new Set();
    this.sessionVersion = 0;
    warmBrowserContext();
  }

  subscribeUnauthorized(listener) {
    this.unauthorizedListeners.add(listener);
    return () => this.unauthorizedListeners.delete(listener);
  }

  subscribeAccessChanged(listener) {
    this.accessChangedListeners.add(listener);
    return () => this.accessChangedListeners.delete(listener);
  }

  invalidateSessionRequests() { this.sessionVersion += 1; }

  subscribeBrandingChanged(listener) {
    this.brandingChangedListeners.add(listener);
    return () => this.brandingChangedListeners.delete(listener);
  }

  notifyBrandingChanged(change) {
    this.brandingChangedListeners.forEach(listener => listener(change));
  }

  async send(url, options) {
    try { return await this.fetcher(url, options); }
    catch (error) {
      if (error?.name === 'AbortError') throw error;
      if (error instanceof TypeError || error?.name === 'NetworkError') throw new Error('We couldn’t connect. Check your connection and try again.');
      throw error;
    }
  }

  async request(path, options = {}) {
    const sessionVersion = this.sessionVersion;
    const method = options.method || 'GET';
    const contextHeaders = browserContextHeaders();
    const headers = { Accept: 'application/json', ...contextHeaders, ...options.headers };
    if (method !== 'GET') {
      const csrfResponse = await this.send(`${this.base}/auth/csrf`, { credentials: 'same-origin', headers: contextHeaders });
      if (!csrfResponse.ok) throw new Error('Your sign-in could not be verified. Refresh the page and try again.');
      headers['X-CSRF-Token'] = (await csrfResponse.json()).csrf_token;
      headers['Content-Type'] = 'application/json';
    }
    const response = await this.send(`${this.base}${path}`, { ...options, method, headers, credentials: 'same-origin' });
    if (response.status === 204) return null;
    if (response.ok && options.responseType === 'blob') return response.blob();
    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
      if (response.status === 403 && response.headers.get('X-OHC-Module-Disabled') && sessionVersion === this.sessionVersion) this.accessChangedListeners.forEach(listener => listener());
      if (response.status === 401 && path !== '/auth/login' && sessionVersion === this.sessionVersion) this.unauthorizedListeners.forEach(listener => listener());
      const error = new Error(apiErrorMessage(data));
      error.status = response.status;
      throw error;
    }
    return data;
  }

  post(path, body, options = {}) { return this.request(path, { ...options, method: 'POST', body: JSON.stringify(body) }); }
  patch(path, body) { return this.request(path, { method: 'PATCH', body: JSON.stringify(body) }); }
  delete(path) { return this.request(path, { method: 'DELETE' }); }

  async upload(path, file, { signal } = {}) {
    const sessionVersion = this.sessionVersion;
    const contextHeaders = browserContextHeaders();
    const csrfResponse = await this.send(`${this.base}/auth/csrf`, { credentials: 'same-origin', headers: contextHeaders, signal });
    if (!csrfResponse.ok) throw new Error('Your sign-in could not be verified. Refresh the page and try again.');
    const headers = { Accept: 'application/json', ...contextHeaders, 'X-CSRF-Token': (await csrfResponse.json()).csrf_token, 'Content-Type': file.type || 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' };
    const response = await this.send(`${this.base}${path}`, { method: 'POST', headers, body: file, credentials: 'same-origin', signal });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
      if (response.status === 403 && response.headers.get('X-OHC-Module-Disabled') && sessionVersion === this.sessionVersion) this.accessChangedListeners.forEach(listener => listener());
      if (response.status === 401 && sessionVersion === this.sessionVersion) this.unauthorizedListeners.forEach(listener => listener());
      const error = new Error(apiErrorMessage(data, 'Unable to complete the import. Please try again.'));
      error.status = response.status;
      error.details = data.detail?.errors;
      throw error;
    }
    return data;
  }
}
