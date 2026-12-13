// Shared manual-entry constraints, including formatted clipboard values.
export const aadhaarInputProps = {
  maxLength: 12,
  inputMode: 'numeric',
  pattern: '[0-9]{12}',
  title: 'Enter exactly 12 digits or leave blank',
  onInput: event => { event.currentTarget.value = event.currentTarget.value.replace(/[^0-9]/g, '').slice(0, 12); },
  onPaste: event => {
    event.preventDefault();
    const node = event.currentTarget, digits = event.clipboardData.getData('text').replace(/[^0-9]/g, '');
    const next = (node.value.slice(0, node.selectionStart) + digits + node.value.slice(node.selectionEnd)).slice(0, 12);
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(node, next);
    node.dispatchEvent(new Event('input', { bubbles: true }));
  },
};
