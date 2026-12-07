const defaultDirectory = '?view=organisations';

// Preserve only directory controls, never arbitrary return URLs or nested state.
function directoryUrl(value) {
  const input = new URLSearchParams(value || '');
  if (input.get('view') !== 'organisations') return defaultDirectory;
  const output = new URLSearchParams({ view: 'organisations' });
  const search = (input.get('search') || '').trim().slice(0, 120);
  const status = input.get('status');
  const module = input.get('module');
  const page = Number(input.get('page'));
  if (search) output.set('search', search);
  if (['active', 'suspended'].includes(status)) output.set('status', status);
  if (['none', 'ohc', 'laboratory', 'pharmacy', 'industry'].includes(module)) output.set('module', module);
  if (Number.isInteger(page) && page > 1 && page <= 100000) output.set('page', String(page));
  return `?${output}`;
}

const suffix = value => value === defaultDirectory ? '' : `&return_to=${encodeURIComponent(value)}`;
export const directoryContextSuffix = search => {
  const input = new URLSearchParams(search);
  if (!input.get('view')) input.set('view', 'organisations');
  return suffix(directoryUrl(input.toString()));
};
export const directoryBackLink = search => directoryUrl(new URLSearchParams(search).get('return_to'));
export const directoryReturnSuffix = search => suffix(directoryBackLink(search));
