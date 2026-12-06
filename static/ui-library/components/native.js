/* global btsUIButton */
'use strict';

// Preserve the browser's picker, keyboard interaction and form validation.

/**
 * Build the native form-control enhancement API.
 * @namespace btsUI.native
 * @returns {Object}
 */
var btsUINative = (() => {
  const types = new Set(['checkbox', 'radio', 'date', 'datetime-local', 'time', 'color', 'range', 'month', 'week']);

  /**
   * Synchronize native styling after changes to an input type or role.
   * @alias btsUI.native.sync
   * @param {HTMLElement} field - Native form control to inspect.
   * @returns {void}
   */
  function sync(field) {
    if (field.type === 'file') {
      const buttons = typeof module !== 'undefined' && module.exports ? require('./button') : btsUIButton;
      buttons.enhanceFileInput(field);
      return;
    }
    if (field.dataset.btsUi === 'file') {
      delete field.dataset.btsUi;
      field.classList.remove('bts-ui-file-input');
    }
    const owns = field.dataset.btsUi === 'native';
    const supported = field.tagName === 'SELECT' || field.tagName === 'INPUT' && types.has(field.type);
    if (!supported || field.getAttribute('role') === 'switch' || field.closest('[data-bts-ui=dropdown]')) {
      if (owns) delete field.dataset.btsUi;
      return;
    }
    if (!field.dataset.btsUi) field.dataset.btsUi = 'native';
  }

  /**
   * Append a native checkbox with a clickable text label.
   * @alias btsUI.native.checkbox
   * @param {(HTMLElement|DocumentFragment)} parent - Container receiving the labelled control.
   * @param {Object} options - Checkbox configuration.
   * @param {string} options.label - Visible and accessible name.
   * @param {string} [options.name] - Form submission key.
   * @param {boolean} [options.checked=false] - Initial state and form reset default.
   * @param {boolean} [options.disabled=false] - Whether interaction is disabled.
   * @returns {HTMLInputElement} The checkbox for reading state and handling native events.
   */
  function checkbox(parent, {label, name, checked = false, disabled = false}) {
    const doc = parent.ownerDocument;
    const caption = doc.createElement('label');
    caption.dataset.btsUi = 'checkbox-label';

    const input = doc.createElement('input');
    input.type = 'checkbox';
    if (name) input.name = name;
    input.defaultChecked = checked;
    input.disabled = disabled;
    sync(input);

    caption.append(input, doc.createTextNode(label));
    parent.append(caption);
    return input;
  }

  return {sync, checkbox};
})();
if (typeof module !== 'undefined' && module.exports) module.exports = btsUINative;
