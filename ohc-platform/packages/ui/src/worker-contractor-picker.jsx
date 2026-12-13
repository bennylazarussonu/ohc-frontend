import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { ChevronDown, X } from 'lucide-react';
import { useOrganisationContext } from './access-context.jsx';
import './worker-contractor-picker.css';

const PAGE_SIZE = 50;

export function ContractorTypeahead({ api: suppliedApi, value, defaultValue = '', onChange, name, label = 'Agency', allowCustom = false, disabled = false, required = false, resource = 'contractors', itemLabel = 'agency', pluralLabel = 'agencies', maxLength = 160 }) {
  const context = useOrganisationContext(), api = suppliedApi || context.api;
  const id = useId(), input = useRef(null), popup = useRef(null), root = useRef(null), request = useRef(null);
  const [localValue, setLocalValue] = useState(defaultValue), [search, setSearch] = useState('');
  const [open, setOpen] = useState(false), [cycle, setCycle] = useState(0), [active, setActive] = useState(-1), [state, setState] = useState({});
  const currentValue = value === undefined ? localValue : value;
  const identity = JSON.stringify([context.session?.organisation?.id, context.session?.user?.id, api?.sessionVersion, resource, search, cycle]);
  const visible = open && !disabled;
  const ready = state.identity === identity, items = ready ? state.items || [] : [];
  const choices = [...(allowCustom ? [] : ['']), ...items];
  const show = () => {
    if (disabled || input.current?.matches(':disabled')) return;
    if (!open) { setSearch(''); setCycle(n => n + 1); setActive(-1); setOpen(true); }
  };
  const change = next => { if (value === undefined) setLocalValue(next); onChange?.(next); };
  const select = next => {
    change(next); setOpen(false); setActive(-1);
    // Notify native form and duplicate-review listeners without submitting a form.
    input.current.value = next;
    input.current.dispatchEvent(new Event('input', { bubbles: true }));
    input.current.focus({ preventScroll: true });
  };

  useEffect(() => {
    if (!visible || !api) return;
    const controller = new AbortController(), attempt = { identity, controller, more: false };
    request.current = attempt;
    const timer = setTimeout(async () => {
      try {
        const data = await api.request(`/workers/${resource}?search=${encodeURIComponent(search)}&page=1&page_size=${PAGE_SIZE}`, { signal: controller.signal });
        if (controller.signal.aborted || request.current !== attempt) return;
        if (!Array.isArray(data.items) || !Number.isInteger(data.total)) throw Error(`${label} list could not be loaded. Please retry.`);
        setState({ identity, items: data.items, total: data.total, page: 1 });
      } catch (error) { if (!controller.signal.aborted && request.current === attempt) setState({ identity, items: [], error: error.message }); }
    }, search ? 200 : 0);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [api, identity, search, visible, label, resource]);

  const more = async () => {
    const attempt = request.current;
    if (!ready || !state.page || !visible || !attempt || attempt.identity !== identity || attempt.more || state.page * PAGE_SIZE >= state.total) return;
    attempt.more = true; setState(old => ({ ...old, more: true, error: '' }));
    try {
      const page = state.page + 1;
      const data = await api.request(`/workers/${resource}?search=${encodeURIComponent(search)}&page=${page}&page_size=${PAGE_SIZE}`, { signal: attempt.controller.signal });
      if (attempt.controller.signal.aborted || request.current !== attempt) return;
      if (!Array.isArray(data.items) || !Number.isInteger(data.total) || data.page !== page) throw Error(`More ${pluralLabel} could not be loaded. Please retry.`);
      setState(old => ({ identity, items: [...new Set([...old.items, ...data.items])], total: data.total, page }));
    } catch (error) { if (!attempt.controller.signal.aborted && request.current === attempt) setState(old => ({ ...old, more: false, error: error.message })); }
    finally { attempt.more = false; }
  };

  useLayoutEffect(() => {
    if (!visible || !popup.current) return;
    const node = popup.current;
    const position = () => {
      const box = input.current.getBoundingClientRect(), view = window.visualViewport;
      const left = view?.offsetLeft || 0, top = view?.offsetTop || 0, width = view?.width || innerWidth, height = view?.height || innerHeight;
      const below = top + height - box.bottom - 8, above = box.top - top - 8, upwards = below < 180 && above > below;
      node.style.width = `${Math.min(Math.max(box.width, 220), width - 16)}px`;
      node.style.left = `${Math.max(left + 8, Math.min(box.left, left + width - node.offsetWidth - 8))}px`;
      node.style.maxHeight = `${Math.max(80, Math.min(340, upwards ? above : below))}px`;
      node.style.top = `${upwards ? Math.max(top + 8, box.top - node.offsetHeight - 4) : box.bottom + 4}px`;
    };
    if (node.showPopover) node.showPopover(); else node.removeAttribute('popover');
    position();
    const observer = new ResizeObserver(position); observer.observe(node);
    window.addEventListener('resize', position); window.addEventListener('scroll', position, true);
    window.visualViewport?.addEventListener('resize', position); window.visualViewport?.addEventListener('scroll', position);
    const outside = event => { if (!root.current?.contains(event.target) && !node.contains(event.target)) setOpen(false); };
    document.addEventListener('pointerdown', outside, true); document.addEventListener('focusin', outside);
    return () => {
      if (node.hidePopover && node.matches(':popover-open')) node.hidePopover(); observer.disconnect();
      window.removeEventListener('resize', position); window.removeEventListener('scroll', position, true);
      window.visualViewport?.removeEventListener('resize', position); window.visualViewport?.removeEventListener('scroll', position);
      document.removeEventListener('pointerdown', outside, true); document.removeEventListener('focusin', outside);
    };
  }, [visible]);

  useEffect(() => { if (visible && active >= 0) document.getElementById(`${id}-option-${active}`)?.scrollIntoView({ block: 'nearest' }); }, [active, id, visible]);

  return <div ref={root} className="field agency-picker"><label htmlFor={id}>{label}</label>
    <div className="agency-picker-control">
      <input ref={input} id={id} name={name} type="text" role="combobox" aria-expanded={visible} aria-autocomplete="list" aria-controls={`${id}-list`} aria-activedescendant={visible && active >= 0 && active < choices.length ? `${id}-option-${active}` : undefined} value={currentValue} maxLength={maxLength} required={required} placeholder={allowCustom ? `Choose or enter ${/^[aeiou]/i.test(itemLabel) ? 'an' : 'a'} ${itemLabel}` : `All ${pluralLabel}`} autoComplete="off" disabled={disabled} onFocus={show} onClick={show} onChange={event => { change(event.target.value); setSearch(event.target.value); setActive(-1); setOpen(true); }} onKeyDown={event => {
        if (event.key === 'Escape' && visible) { event.preventDefault(); event.stopPropagation(); setOpen(false); }
        else if (event.key === 'Tab') setOpen(false);
        else if (['ArrowDown', 'ArrowUp'].includes(event.key)) {
          event.preventDefault(); show();
          const next = event.key === 'ArrowDown' ? Math.min(active + 1, choices.length - 1) : Math.max(0, active - 1);
          setActive(next); if (next === choices.length - 1) more();
        } else if (event.key === 'Enter' && visible) { event.preventDefault(); if (active >= 0 && choices[active] !== undefined) select(choices[active]); else setOpen(false); }
      }} />
      {currentValue && <button type="button" className="agency-picker-clear" aria-label={`Clear ${label}`} disabled={disabled} onClick={() => select('')}><X size={15} aria-hidden="true" /></button>}
      <button type="button" className="agency-picker-toggle" aria-label={visible ? `Hide ${label} list` : `Show ${label} list`} disabled={disabled} onMouseDown={event => event.preventDefault()} onClick={() => { if (visible) setOpen(false); else { show(); input.current.focus(); } }}><ChevronDown size={16} aria-hidden="true" /></button>
    </div>
    {visible && <div ref={popup} popover="manual" className="agency-picker-popup" onKeyDown={event => { if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); setOpen(false); input.current.focus(); } }}>
      <div id={`${id}-list`} role="listbox" aria-label={`${label} suggestions`} className="agency-picker-options" onScroll={event => { const node = event.currentTarget; if (node.scrollHeight - node.scrollTop - node.clientHeight < 48) more(); }}>
        {choices.map((option, index) => <button key={option || '__all__'} type="button" role="option" tabIndex={-1} id={`${id}-option-${index}`} aria-selected={currentValue === option} data-active={active === index} onMouseDown={event => event.preventDefault()} onClick={() => select(option)}>{option || `All ${pluralLabel}`}</button>)}
      </div>
      <div className="agency-picker-status" role="status">{!api ? `${label} suggestions are unavailable.` : !ready ? `Loading ${pluralLabel}...` : state.error ? <span role="alert">{state.error}</span> : !items.length ? `No matching ${pluralLabel}` : `${items.length} of ${state.total} ${pluralLabel}`}</div>
      {ready && state.error && <button type="button" className="agency-picker-more" onClick={() => state.page ? more() : setCycle(n => n + 1)}>Retry</button>}
      {ready && !state.error && state.page * PAGE_SIZE < state.total && <button type="button" className="agency-picker-more" disabled={state.more} onClick={more}>{state.more ? 'Loading more...' : `Show more ${pluralLabel}`}</button>}
      {allowCustom && <small className="agency-picker-hint">You can also enter a new {itemLabel}.</small>}
    </div>}
  </div>;
}
