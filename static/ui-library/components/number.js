/* global btsUIButton */
'use strict';

/**
 * Stepping and synchronization returned by number.attach.
 * @interface btsUI.number.Field
 * @property {HTMLElement} wrap - Container for the input and stepper.
 * @property {function():void} sync - Synchronize button availability with the input.
 */

/**
 * Build the numeric editing and stepper API.
 * @namespace btsUI.number
 * @returns {Object}
 */
var btsUINumber = (() => {
  /**
   * Permit a numeric step when no application predicate is supplied.
   * @private
   * @returns {boolean} Always true.
   */
  function allowStep() {
    return true;
  }

  /**
   * Test whether a control is read-only or effectively disabled.
   * @private
   * @param {HTMLInputElement} input - Native input being enhanced.
   * @returns {boolean}
   */
  const blocked = input => input.disabled || input.readOnly || input.matches(':disabled');

  /**
   * Append increment and decrement controls beside an input.
   * @alias btsUI.number.createStepper
   * @param {HTMLInputElement} input - Native input being enhanced.
   * @param {Object} options - Configuration for this operation.
   * @param {Function} options.change - Applies the requested step direction and modifier.
   * @param {Array<string>} options.labels - Accessible increase and decrease labels, in that order.
   * @param {Function} [options.allowed] - Predicate checked before changing the numeric value.
   * @param {string} [options.prefix] - Class prefix for the numeric stepper.
   * @returns {{element: HTMLElement, sync: Function}} The button group and its availability updater.
   */
  function createStepper(input, {
    change,
    labels,
    allowed = allowStep,
    prefix = 'duration-input',
  }) {
    const doc = input.ownerDocument, element = doc.createElement('span');
    element.className = prefix + '-stepper';
    const buttonsApi = typeof module !== 'undefined' && module.exports ? require('./button') : btsUIButton;

    /**
     * Create an accessible button for one step direction.
     * @private
     * @param {number} direction - Step direction, either 1 or -1.
     * @param {number} index - Zero-based position in the collection.
     * @returns {HTMLButtonElement} The configured native button.
     */
    function makeStepButton(direction, index) {
      const button = buttonsApi.create({document: doc, label: labels[index], iconOnly: true, icon: 'down', variant: 'step'});
      button.tabIndex = -1;
      button.classList.add(prefix + (direction > 0 ? '-increase' : '-decrease'));
      button.setAttribute('data-step', direction > 0 ? 'up' : 'down');

      /**
       * Preserve input focus on a primary pointer press.
       * @private
       * @param {PointerEvent} event - Event delivered by the browser.
       * @returns {void}
       */
      const preserveFocus = event => {
        if (event.button === 0) event.preventDefault();
      };
      button.addEventListener('pointerdown', preserveFocus);

      /**
       * Focus the numeric field and apply the requested step.
       * @private
       * @param {MouseEvent} event - Event delivered by the browser.
       * @returns {void}
       */
      const applyStep = event => {
        event.preventDefault();
        if (blocked(input) || !allowed()) return;
        input.focus();
        change(direction, event.shiftKey);
      };
      button.addEventListener('click', applyStep);
      element.append(button);
      return button;
    }
    const buttons = [1, -1].map(makeStepButton);

    /**
     * Synchronize stepper availability with the input.
     * @private
     * @returns {void}
     */
    const sync = () => {
      for (const button of buttons) {
        const disabled = input.disabled || input.readOnly;
        if (button.disabled !== disabled) button.disabled = disabled;
      }
    };
    sync();
    new doc.defaultView.MutationObserver(sync).observe(input, {attributes: true, attributeFilter: ['disabled', 'readonly']});
    input.after(element);
    return {element, sync};
  }

  /**
   * Install handlers that keep invalid edits out of change listeners.
   * @private
   * @param {HTMLInputElement} input - Native input being enhanced.
   * @returns {void}
   */
  function guardEdits(input) {
    let before, committed = input.value;
    // Allow prefixes such as 0.2 while entering 0.25, or 1 for a
    // minimum of 10. Only a native-valid value may reach change handlers.

    /**
     * Test whether more digits could produce a valid in-range value.
     * @private
     * @returns {boolean}
     */
    function canExtend() {
      const text = input.value;
      if (!text || !/^-?\d+(?:\.\d+)?$/.test(text)) return false;
      const negative = text.startsWith('-'), n = Math.abs(input.valueAsNumber);
      const min = input.min === '' ? -Infinity : Number(input.min);
      const max = input.max === '' ? Infinity : Number(input.max);
      const step = input.step === 'any' ? 0 : Number(input.step || 1);
      const base = input.min !== '' ? min : Number(input.defaultValue || 0);
      const magnitudeMin = negative ? -max : min, magnitudeMax = negative ? -min : max;
      const origin = negative ? -base : base;

      /**
       * Check whether a numeric prefix range intersects the step grid.
       * @private
       * @param {number} start - Boundary of the candidate range.
       * @param {number} endExclusive - Boundary of the candidate range.
       * @returns {boolean}
       */
      function intersects(start, endExclusive) {
        const lower = Math.max(start, magnitudeMin);
        if (lower > magnitudeMax || lower >= endExclusive) return false;
        if (!step) return true;
        // Normalize floating-point noise around exact decimal grid points.
        const tick = Math.ceil(Number(((lower - origin) / step).toPrecision(15)));
        const candidate = Number((origin + tick * step).toPrecision(15));
        return candidate <= magnitudeMax && candidate < endExclusive;
      }
      const digits = (text.split('.')[1] || '').length;
      if (intersects(n, Number((n + 10 ** -digits).toPrecision(15)))) return true;
      if (digits || !n) return false;
      for (let scale = 10; Number.isSafeInteger(n * scale) && n * scale <= magnitudeMax; scale *= 10) {
        if (intersects(n * scale, (n + 1) * scale)) return true;
      }
      return false;
    }

    /**
     * Record the committed value when the edit begins.
     * @private
     * @returns {void}
     */
    function rememberValue() {
      committed = input.value;
    }
    input.addEventListener('focus', rememberValue);

    /**
     * Reject malformed insertions before the browser applies them.
     * @private
     * @param {InputEvent} event - Event delivered by the browser.
     * @returns {void}
     */
    function checkInsertion(event) {
      before = input.value;
      if (event.isComposing || !event.inputType.startsWith('insert')) return;
      const data = event.data ?? event.dataTransfer?.getData('text/plain');
      if (data?.length > 1 && !/^[+-]?(?:\d+(?:[.,]\d*)?|[.,]\d+)(?:e[+-]?\d+)?$/i.test(data)) {
        event.preventDefault();
        return;
      }
      const base = Number(input.min || input.defaultValue || 0);
      if (data && Number.isInteger(Number(input.step || 1)) && Number.isInteger(base) && /[.,]/.test(data)) event.preventDefault();
    }
    input.addEventListener('beforeinput', checkInsertion);

    /**
     * Allow viable prefixes and roll back invalid insertions.
     * @private
     * @param {InputEvent} event - Event delivered by the browser.
     * @returns {void}
     */
    function checkInsertedValue(event) {
      if (before === undefined || !event.inputType?.startsWith('insert') || event.isComposing) return;
      const previous = before;
      before = undefined;
      if (input.validity.valid) return;
      const typing = event.inputType === 'insertText' && event.data?.length === 1;
      if (typing && (canExtend() || input.validity.badInput && /^[.,+-]$/.test(event.data))) {
        event.stopImmediatePropagation();
        return;
      }
      input.value = previous;
      event.stopImmediatePropagation();
    }
    input.addEventListener('input', checkInsertedValue, true);

    /**
     * Commit valid changes or restore the last committed value.
     * @private
     * @param {Event} event - Event delivered by the browser.
     * @returns {void}
     */
    function commitValue(event) {
      if (!input.validity.valid) {
        event.stopImmediatePropagation();
        input.value = committed;
        return;
      }
      committed = input.value;
    }
    input.addEventListener('change', commitValue, true);

    /**
     * Restore the last valid value when focus leaves.
     * @private
     * @returns {void}
     */
    function restoreInvalidValue() {
      if (!input.validity.valid) input.value = committed;
    }
    input.addEventListener('blur', restoreInvalidValue, true);
  }

  /**
   * Enhance a number input once and return its step controller.
   * @alias btsUI.number.attach
   * @param {HTMLInputElement} input - Connected input of type number.
   * @param {Object} [options={}] - Configuration for this operation.
   * @param {number} [options.increment] - Amount per normal numeric step.
   * @param {HTMLElement} [options.container] - Element surrounding the control.
   * @param {boolean} [options.fill] - Expand to the available inline width.
   * @param {Function} [options.allowed] - Predicate checked before changing the numeric value.
   * @param {Array<string>} [options.labels] - Accessible increase and decrease labels, in that order.
   * @param {string} [options.hint] - Additional editing instructions.
   * @returns {(btsUI.number.Field|null)} Stepping and synchronization returned by number.attach.
   */
  function attach(input, {
    increment,
    container,
    fill = false,
    allowed = allowStep,
    labels = ['Increase', 'Decrease'],
    hint = '',
  } = {}) {
    if (input.btsNumber) return input.btsNumber;
    if (input.type !== 'number') return null;
    const doc = input.ownerDocument, wrap = container || doc.createElement('span');
    wrap.classList.add('number-input-wrap', 'bts-ui-number-wrap');
    wrap.toggleAttribute('data-fill', fill);
    if (!container) {
      input.before(wrap);
      wrap.append(input);
    }
    input.classList.add('number-input');
    input.dataset.btsUi = 'number';
    input.inputMode = Number.isInteger(Number(input.step || 1)) ? 'numeric' : 'decimal';

    /**
     * Apply a normal or coarse step and emit events on change.
     * @alias btsUI.number.Field#step
     * @param {number} direction - Step direction, either 1 or -1.
     * @param {boolean} [coarse=false] - Whether to apply ten increments.
     * @returns {boolean} True when the native input value changed.
     */
    function step(direction, coarse = false) {
      if (blocked(input) || !allowed()) return false;
      const before = input.value, precision = input.step === 'any' ? null : Number(input.step || 1);
      const amount = (increment || precision || 1) * (coarse ? 10 : 1);
      const count = precision && amount / precision;
      if (count && Math.abs(count - Math.round(count)) < 1e-7) {
        if (direction > 0) {
          input.stepUp(Math.round(count));
        } else {
          input.stepDown(Math.round(count));
        }
      } else {
        const min = input.min === '' ? -Infinity : Number(input.min), max = input.max === '' ? Infinity : Number(input.max);
        const value = Number.isFinite(input.valueAsNumber) ? input.valueAsNumber : 0;
        input.value = String(Math.max(min, Math.min(max, Number((value + direction * amount).toPrecision(15)))));
      }
      if (input.value === before) return false;
      const Event = doc.defaultView.Event;
      input.dispatchEvent(new Event('input', {bubbles: true}));
      input.dispatchEvent(new Event('change', {bubbles: true}));
      return true;
    }
    guardEdits(input);
    const arrows = createStepper(input, {change: step, labels, allowed, prefix: 'number-input'});
    if (!input.title) input.title = hint;

    /**
     * Route the up and down arrow keys through the same step operation.
     * @private
     * @param {KeyboardEvent} event - Event delivered by the browser.
     * @returns {void}
     */
    function stepWithKeyboard(event) {
      if (event.altKey || event.ctrlKey || event.metaKey || event.isComposing || blocked(input)) return;
      if (['ArrowUp', 'ArrowDown'].includes(event.key)) {
        event.preventDefault();
        step(event.key === 'ArrowUp' ? 1 : -1, event.shiftKey);
      }
    }
    input.addEventListener('keydown', stepWithKeyboard);
    return input.btsNumber = {step, wrap, sync: arrows.sync};
  }
  return {attach, createStepper};
})();

if (typeof module !== 'undefined' && module.exports) module.exports = btsUINumber;
