import type { ComponentPropsWithRef } from 'react';
import { clsx } from 'clsx';

type TableProps = ComponentPropsWithRef<'table'> & { scrollLabel?: string; containerClassName?: string };

export function Table({ className, containerClassName, scrollLabel = 'Scrollable records', ...props }: TableProps) {
  return <div className={clsx('data-table-scroll', containerClassName)} tabIndex={0} role="region" aria-label={scrollLabel}><table className={clsx('ohc-table', className)} {...props} /></div>;
}
export function TableHeader({ className, ...props }: ComponentPropsWithRef<'thead'>) { return <thead className={clsx('ohc-table-header', className)} {...props} />; }
export function TableBody({ className, ...props }: ComponentPropsWithRef<'tbody'>) { return <tbody className={clsx('ohc-table-body', className)} {...props} />; }
export function TableFooter({ className, ...props }: ComponentPropsWithRef<'tfoot'>) { return <tfoot className={clsx('ohc-table-footer', className)} {...props} />; }
export function TableRow({ className, ...props }: ComponentPropsWithRef<'tr'>) { return <tr className={clsx('ohc-table-row', className)} {...props} />; }
export function TableHead({ className, scope = 'col', ...props }: ComponentPropsWithRef<'th'>) { return <th scope={scope} className={clsx('ohc-table-head', className)} {...props} />; }
export function TableCell({ className, ...props }: ComponentPropsWithRef<'td'>) { return <td className={clsx('ohc-table-cell', className)} {...props} />; }
export function TableCaption({ className, ...props }: ComponentPropsWithRef<'caption'>) { return <caption className={clsx('ohc-table-caption', className)} {...props} />; }
