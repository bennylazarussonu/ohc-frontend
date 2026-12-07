import { useEffect, useId, useRef, type ReactNode } from 'react';
import { ChevronDown, Download } from 'lucide-react';
import { Button } from './controls';

/** A disclosure with native form controls and buttons, rather than a nested ARIA menu. */
export function DownloadMenu({ label, open, onOpenChange, busy = false, disabled = false, children }: {
  label: string; open: boolean; onOpenChange: (open: boolean) => void; busy?: boolean; disabled?: boolean; children: ReactNode;
}) {
  const root = useRef<HTMLDivElement>(null);
  const previouslyOpen = useRef(open);
  const id = useId();
  useEffect(() => {
    if (previouslyOpen.current && !open && document.activeElement === document.body && !root.current?.closest('[hidden]')) root.current?.querySelector('button')?.focus();
    previouslyOpen.current = open;
  }, [open]);
  useEffect(() => {
    if (!open) return;
    const outside = (event: PointerEvent) => { if (!busy && !root.current?.contains(event.target as Node)) onOpenChange(false); };
    document.addEventListener('pointerdown', outside);
    return () => document.removeEventListener('pointerdown', outside);
  }, [open, busy, onOpenChange]);
  return <div className="ohc-download-menu" ref={root} onKeyDown={event => {
    if (event.key === 'Escape' && open && !busy) { event.preventDefault(); event.stopPropagation(); onOpenChange(false); root.current?.querySelector('button')?.focus(); }
  }}>
    <Button aria-label={label} aria-expanded={open} aria-controls={id} disabled={disabled || busy} busy={busy} onClick={() => { if (!busy) onOpenChange(!open); }}><Download size={17} aria-hidden="true" />{busy ? 'Preparing…' : 'Download'}<ChevronDown size={15} aria-hidden="true" /></Button>
    {open && <div id={id} className="ohc-download-popover">{children}</div>}
  </div>;
}
