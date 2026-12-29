/** Keep each button's feedback independent when the live example changes. */
export function bindCopy(button: HTMLButtonElement, code: HTMLElement) {
  const label = button.querySelector('span')!;
  const initial = label.textContent;
  let timer = 0;
  function reset() {
    clearTimeout(timer);
    label.textContent = initial;
    delete button.dataset.copied;
  }
  button.disabled = false;
  button.addEventListener('click', async () => {
    const text = code.textContent ?? '';
    reset();
    try {
      await navigator.clipboard.writeText(text);
      if (code.textContent !== text) return;
      label.textContent = 'Copied';
      button.dataset.copied = '';
    } catch {
      if (code.textContent !== text) return;
      const details = code.closest('details');
      if (details) {
        details.open = true;
        code.closest('pre')?.focus();
      }
      window.getSelection()?.selectAllChildren(code);
      label.textContent = 'Select & copy';
    }
    timer = window.setTimeout(reset, 2000);
  });
  return reset;
}
