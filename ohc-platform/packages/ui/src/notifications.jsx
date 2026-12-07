import { useEffect, useId, useState } from 'react';
import { Plus, RefreshCw } from 'lucide-react';
import { Button, Empty, Field, Loading, Notice, PageTitle, Pagination } from './components.jsx';
import { goToPage, pageFromUrl, useResource } from './hooks.js';
import { AnnouncementCard } from './announcement-card.jsx';
import { announcementCategories, announcementPriorities } from './notification-catalog.js';

function localDate(value) {
  const date = new Date(value);
  return new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
}

function NotificationForm({ notice, api, onSaved, onCancel }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const messageId = useId();
  const [initialExpiry] = useState(() => localDate(notice?.expires_at || Date.now() + 86400000));
  return <section className="editor"><div className="section-heading"><h2>{notice ? 'Edit notification' : 'New notification'}</h2><Button variant="ghost" disabled={busy} onClick={onCancel}>Cancel</Button></div>
    <form onSubmit={async event => {
      event.preventDefault(); if (busy) return; setError('');
      const form = new FormData(event.currentTarget);
      const title = form.get('title').trim();
      const enteredExpiry = form.get('expires_at');
      const expiry = new Date(notice && enteredExpiry === initialExpiry ? notice.expires_at : enteredExpiry);
      if (!title) { setError('Enter a notification title.'); return; }
      if (!Number.isFinite(expiry.getTime()) || expiry <= new Date()) { setError('Choose an expiry date and time in the future.'); return; }
      const payload = { title, message: form.get('message'), expires_at: expiry.toISOString(), category: form.get('category'), priority: form.get('priority') };
      setBusy(true);
      try {
        if (notice) await api.patch(`/notifications/${notice.id}`, payload);
        else await api.post('/notifications', payload);
        onSaved(notice ? 'Notification updated.' : 'Notification published.');
      } catch (e) { setError(e.message); } finally { setBusy(false); }
    }}>
      <div className="announcement-form"><Field label="Title" name="title" defaultValue={notice?.title || ''} required maxLength={160} disabled={busy} />
        <div className="announcement-form-options"><Field label="Category" name="category" defaultValue={notice?.category || 'general'} disabled={busy}>{Object.entries(announcementCategories).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</Field><Field label="Priority" name="priority" defaultValue={notice?.priority || 'normal'} disabled={busy}>{Object.entries(announcementPriorities).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</Field></div>
        <div className="field"><label htmlFor={messageId}>Message</label><textarea id={messageId} name="message" defaultValue={notice?.message || ''} maxLength={5000} rows={5} disabled={busy} /></div>
        <Field label="Expires at" name="expires_at" type="datetime-local" required defaultValue={initialExpiry} disabled={busy} hint="Shown in your local time. Staff stop seeing this notice at expiry." />
      </div><Notice>{error}</Notice><Button type="submit" disabled={busy} busy={busy}>{busy ? 'Saving…' : notice ? 'Save changes' : 'Publish'}</Button>
    </form></section>;
}

export function NotificationsPage({ session, api, onChanged }) {
  const page = pageFromUrl();
  const resource = useResource(api, `/notifications?page=${page}`);
  const { reload } = resource;
  const admin = session.user.role === 'ADMIN';
  const [form, setForm] = useState(null);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    const refresh = () => { if (document.visibilityState !== 'hidden') reload(); };
    window.addEventListener('focus', refresh);
    const timer = setInterval(refresh, 60000);
    return () => { window.removeEventListener('focus', refresh); clearInterval(timer); };
  }, [reload]);
  const saved = text => { setForm(null); setError(''); setMessage(text); resource.reload(); onChanged(); };
  const mutate = async (notice, remove) => {
    const verb = remove ? 'Delete' : 'Unpublish';
    if (!window.confirm(`${verb} “${notice.title}”? ${remove ? 'This removes the announcement permanently.' : 'Staff will no longer see it.'}`)) return;
    setBusy(true); setError(''); setMessage('');
    try {
      if (remove) await api.delete(`/notifications/${notice.id}`);
      else await api.patch(`/notifications/${notice.id}`, { status: 'inactive' });
      saved(remove ? 'Notification deleted.' : 'Notification unpublished.');
    } catch (e) { setError(e.message); } finally { setBusy(false); }
  };
  return <><PageTitle title="Notifications" description={admin ? 'Publish updates for everyone in your organisation.' : 'Updates from your organisation.'} action={<div className="form-actions"><Button variant="secondary" disabled={resource.loading} onClick={resource.reload}><RefreshCw size={16} />Refresh</Button>{admin && !form && <Button onClick={() => { setForm({}); setError(''); setMessage(''); }}><Plus size={17} />Add new</Button>}</div>} />
    <Notice success>{message}</Notice><Notice>{error}</Notice>
    {form && <NotificationForm key={form.id || 'new'} notice={form.id ? form : null} api={api} onSaved={saved} onCancel={() => setForm(null)} />}
    {resource.loading ? <Loading /> : resource.error ? <><Notice>{resource.error}</Notice><Button variant="secondary" onClick={resource.reload}>Try again</Button></> : resource.data && <>
      {resource.data.items.length ? <section className="announcement-list" aria-label="Organisation announcements">{resource.data.items.map(notice => <AnnouncementCard key={notice.id} notice={notice} admin={admin} busy={busy} onEdit={value => { setForm(value); setError(''); setMessage(''); }} onUnpublish={value => mutate(value, false)} onDelete={value => mutate(value, true)} />)}</section> : <Empty title="No notifications" description={admin ? 'Publish an announcement when your team needs an update.' : 'Active announcements will appear here.'} />}
      <Pagination page={page} total={resource.data.total} onPage={goToPage} />
    </>}
  </>;
}

export function useNotificationCount(api, enabled, userId, version) {
  const [count, setCount] = useState(null);
  useEffect(() => {
    if (!enabled) return;
    let active = true;
    const refresh = () => {
      if (document.visibilityState === 'hidden') return;
      api.request('/notifications/count').then(data => { if (active) setCount(data.count); }).catch(() => { if (active) setCount(null); });
    };
    refresh();
    window.addEventListener('focus', refresh);
    const timer = setInterval(refresh, 60000);
    return () => { active = false; window.removeEventListener('focus', refresh); clearInterval(timer); };
  }, [api, enabled, userId, version]);
  return enabled ? count : null;
}
