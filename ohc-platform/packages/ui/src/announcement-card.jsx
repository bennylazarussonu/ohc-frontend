import { useId } from 'react';
import { CalendarDays, Clock3, Pencil, Tag, Trash2 } from 'lucide-react';
import { Avatar, Button, dateTime, StatusBadge } from './components.jsx';
import { announcementCategories, announcementPriorities } from './notification-catalog.js';

/** Full-message announcement presentation shared by administrative and staff boards. */
export function AnnouncementCard({ notice, admin = false, busy = false, onEdit, onUnpublish, onDelete }) {
  const headingId = useId();
  const priority = Object.hasOwn(announcementPriorities, notice.priority) ? notice.priority : 'normal';
  const category = announcementCategories[notice.category] || announcementCategories.general;
  const publisher = notice.publisher?.name || 'Publisher unavailable';
  const active = notice.status === 'active';
  const status = notice.status === 'inactive' ? 'Unpublished' : notice.status === 'expired' ? 'Expired' : 'Active';
  return <article className={`surface-panel announcement-card announcement-priority-${priority}`} aria-labelledby={headingId}>
    <header className="announcement-card-header">
      <div className="announcement-title-block"><div className="announcement-tags"><span className="announcement-category"><Tag size={14} aria-hidden="true" />{category}</span><span className={`announcement-priority-badge announcement-priority-badge-${priority}`}>{announcementPriorities[priority]}</span></div><h2 id={headingId}>{notice.title}</h2></div>
      <StatusBadge tone={active ? 'success' : 'neutral'}>{status}</StatusBadge>
    </header>
    {notice.message && <p className="announcement-message">{notice.message}</p>}
    <footer className="announcement-card-footer">
      <div className="announcement-publisher"><Avatar name={notice.publisher?.name} size="small" tone="green" /><div><span>Published by</span><strong>{publisher}</strong></div></div>
      <dl className="announcement-timeline"><div><dt><CalendarDays size={15} aria-hidden="true" />Published</dt><dd><time dateTime={notice.published_at}>{dateTime(notice.published_at)}</time></dd></div><div><dt><Clock3 size={15} aria-hidden="true" />Expires</dt><dd><time dateTime={notice.expires_at}>{dateTime(notice.expires_at)}</time></dd></div>{notice.unpublished_at && <div><dt>Unpublished on</dt><dd><time dateTime={notice.unpublished_at}>{dateTime(notice.unpublished_at)}</time></dd></div>}</dl>
    </footer>
    {admin && <div className="announcement-actions">{active && <><Button variant="ghost" disabled={busy} aria-label={`Edit ${notice.title}`} onClick={() => onEdit(notice)}><Pencil size={16} />Edit</Button><Button variant="secondary" disabled={busy} aria-label={`Unpublish ${notice.title}`} onClick={() => onUnpublish(notice)}>Unpublish</Button></>}<Button variant="ghost" disabled={busy} aria-label={`Delete ${notice.title}`} onClick={() => onDelete(notice)}><Trash2 size={16} />Delete</Button></div>}
  </article>;
}
