import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import {
  ActionGroup,
  AppPage,
  Button,
  Dialog,
  EmptyState,
  ErrorState,
  FilterBar,
  PageHeader,
  FormLayout,
  ReviewSummary,
  SelectField,
  StatusBadge,
  TextField,
} from '@/components/ui/ohc';

describe('OHC foundation controls and feedback', () => {
  it('connects visible labels to text and select controls', () => {
    render(<FilterBar><TextField label="Find item" placeholder="Search stock" /><SelectField label="Item type"><option>All items</option></SelectField></FilterBar>);

    expect(screen.getByLabelText('Find item')).toHaveAttribute('placeholder', 'Search stock');
    expect(screen.getByLabelText('Item type')).toHaveValue('All items');
  });

  it('renders direct action and status text instead of icon-only state', () => {
    render(<><Button>Receive stock</Button><StatusBadge tone="warning">Expired</StatusBadge></>);

    expect(screen.getByRole('button', { name: 'Receive stock' })).toBeEnabled();
    expect(screen.getByText('Expired')).toBeVisible();
  });

  it('shows an actionable empty state and retryable error state', async () => {
    const start = vi.fn();
    const retry = vi.fn();
    render(<><EmptyState title="No batches received" description="Receive an invoice to add stock." action={<Button onClick={start}>Receive stock</Button>} /><ErrorState message="Stock could not be loaded" onRetry={retry} /></>);

    await userEvent.click(screen.getByRole('button', { name: 'Receive stock' }));
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(start).toHaveBeenCalledOnce();
    expect(retry).toHaveBeenCalledOnce();
    expect(screen.getByRole('alert')).toHaveTextContent('Stock could not be loaded');
  });

  it('gives a page one heading and one primary action group', () => {
    render(<AppPage><PageHeader title="Stock" description="Batch-wise inventory" actions={<ActionGroup><Button>Receive stock</Button></ActionGroup>} /></AppPage>);

    expect(screen.getByRole('heading', { level: 1, name: 'Stock' })).toBeVisible();
    expect(screen.getByText('Batch-wise inventory')).toBeVisible();
    expect(screen.getByRole('button', { name: 'Receive stock' })).toBeVisible();
  });

  it('closes a dialog with Escape and returns focus to its trigger', async () => {
    function DialogHarness() {
      const [open, setOpen] = useState(false);
      return <><Button onClick={() => setOpen(true)}>Receive stock</Button><Dialog open={open} onOpenChange={setOpen} title="Receive stock"><TextField label="Invoice number" /></Dialog></>;
    }
    render(<DialogHarness />);

    const trigger = screen.getByRole('button', { name: 'Receive stock' });
    await userEvent.click(trigger);
    expect(screen.getByRole('dialog', { name: 'Receive stock' })).toBeVisible();
    await userEvent.keyboard('{Escape}');
    expect(screen.queryByRole('dialog', { name: 'Receive stock' })).not.toBeInTheDocument();
    expect(trigger).toHaveFocus();
  });

  it('groups form fields and presents a labelled review summary', () => {
    render(<><FormLayout title="Invoice details"><TextField label="Invoice number" /></FormLayout><ReviewSummary title="Review receipt" items={[{ label: 'Vendor', value: 'Northstar Medical' }, { label: 'Total', value: '₹1,200' }]} /></>);

    expect(screen.getByRole('group', { name: 'Invoice details' })).toContainElement(screen.getByLabelText('Invoice number'));
    expect(screen.getByRole('heading', { name: 'Review receipt' })).toBeVisible();
    expect(screen.getByText('Northstar Medical')).toBeVisible();
    expect(screen.getByText('₹1,200')).toBeVisible();
  });
});
