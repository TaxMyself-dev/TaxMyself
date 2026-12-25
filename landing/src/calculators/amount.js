export const webinarAmount = (() => {
  function read(input) {
    if (!input.hasAttribute('data-money')) return input.valueAsNumber;
    const raw = input.value.replaceAll(',', '');
    if (!/^(?:\d+(?:\.\d{0,2})?|\.\d{1,2})$/.test(raw)) return NaN;
    const n = Number(raw);
    return Number.isFinite(n) && n >= Number(input.min) && (!input.max || n <= Number(input.max)) ? n : NaN;
  }
  function format(input) {
    const old = input.value,
      pos = input.selectionStart ?? old.length;
    const raw = old.replaceAll(',', '');
    if (/^\d+(?:\.\d*)?$/.test(raw)) {
      const [whole, dec] = raw.split('.');
      const value = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ',') + (dec === undefined ? '' : '.' + dec);
      if (old !== value) {
        let left = old.slice(0, pos).replaceAll(',', '').length,
          caret = 0;
        while (left && caret < value.length) if (value[caret++] !== ',') left--;
        input.value = value;
        input.setSelectionRange(caret, caret);
      }
    }
    input.setCustomValidity(
      Number.isFinite(read(input)) ? '' : 'הזינו סכום תקין עם עד שתי ספרות אחרי הנקודה ובטווח המותר',
    );
  }
  function set(input, value) {
    input.value = String(value);
    format(input);
  }
  document.querySelectorAll('input[data-money]').forEach((input) => {
    input.addEventListener('beforeinput', (e) => {
      const p = input.selectionStart;
      if (p !== input.selectionEnd) return;
      if (e.inputType === 'deleteContentBackward' && input.value[p - 1] === ',' && p > 1)
        input.setSelectionRange(p - 2, p);
      if (e.inputType === 'deleteContentForward' && input.value[p] === ',') input.setSelectionRange(p, p + 2);
    });
    input.addEventListener('input', () => format(input));
    format(input);
  });
  return { read, set };
})();
