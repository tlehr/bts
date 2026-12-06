/* global btsUINumber */
'use strict';

/**
 * Segment editing and validation returned by duration.attach.
 * @interface btsUI.duration.Field
 * @property {(number|string|null)} initial - Initial value supplied to attach.
 */

/**
 * Build the interval-aware duration formatting and editing API.
 * @namespace btsUI.duration
 * @returns {Object}
 */
var btsUIDuration = (() => {
  let unitSequence = 0;
  const defaults = {
    minutes: 'Minutes',
    format: 'Minutes:seconds, e.g. 5:30.',
    editing: 'Use the arrow keys to select and adjust a time part.',
    increase: 'Increase selected time part',
    decrease: 'Decrease selected time part',
    invalid: 'Enter a duration in minutes:seconds.',
  };

  /**
   * Translate a validation or editing hint using the default English messages.
   * @private
   * @param {string} key - Translation or keyboard identifier.
   * @param {Object} [options={}] - Configuration for this operation.
   * @returns {string}
   */
  function defaultText(key, {value} = {}) {
    if (key === 'interval') return 'Time increment (minutes:seconds): ' + value + '.';
    if (key === 'min') return 'Enter at least ' + value + ' minutes.';
    if (key === 'max') return 'Enter at most ' + value + ' minutes.';
    return defaults[key];
  }
  const scales = {milliseconds: 1, seconds: 1000, minutes: 60000};

  /**
   * Format a numeric duration as signed minutes, seconds and optional fractions.
   * @alias btsUI.duration.format
   * @param {(number|string|null)} value - Value to render or assign.
   * @param {Object} [options={}] - Configuration for this operation.
   * @param {string} [options.unit] - Unit used for numeric duration values.
   * @returns {string} Formatted duration, or an empty string for empty or non-finite values.
   */
  function format(value, {unit = 'seconds'} = {}) {
    if (value == null || value === '') return '';
    const ms = Math.round(Number(value) * scales[unit]);
    if (!Number.isFinite(ms)) return '';
    const absolute = Math.abs(ms), seconds = Math.floor(absolute / 1000) % 60;
    const fraction = absolute % 1000;
    return (ms < 0 ? '-' : '') + Math.floor(absolute / 60000) + ':' + String(seconds).padStart(2, '0') +
            (fraction ? ',' + String(fraction).padStart(3, '0').replace(/0+$/, '') : '');
  }

  /**
   * Parse minutes and seconds in the requested unit; return NaN for invalid text.
   * @alias btsUI.duration.parse
   * @param {(number|string|null)} value - Value to render or assign.
   * @param {Object} [options={}] - Configuration for this operation.
   * @param {string} [options.unit] - Unit used for numeric duration values.
   * @param {boolean} [options.signed] - Accept negative duration values.
   * @param {boolean} [options.nullable] - Allow an empty duration.
   * @returns {(number|null)} A duration in the requested unit, null for a permitted empty value, or NaN for invalid text.
   */
  function parse(value, {unit = 'seconds', signed = false, nullable = false} = {}) {
    const text = String(value ?? '').trim();
    if (!text && nullable) return null;
    const match = /^(-?)(\d+):([0-5]?\d)(?:[,.](\d{1,3}))?$/.exec(text);
    if (!match || match[1] && !signed) return NaN;
    const ms = (Number(match[2]) * 60000 + Number(match[3]) * 1000 + Number((match[4] || '').padEnd(3, '0'))) * (match[1] ? -1 : 1);
    return Number.isSafeInteger(ms) ? ms / scales[unit] : NaN;
  }

  /**
   * Enhance an input with segmented duration editing and native validation.
   * @alias btsUI.duration.attach
   * @param {HTMLInputElement} input - Native input being enhanced.
   * @param {Object} [options={}] - Configuration for this operation.
   * @param {string} [options.unit] - Unit used for numeric duration values.
   * @param {(number|string|null)} [options.value] - Value to render or assign.
   * @param {number} [options.min] - Limit in the configured value unit.
   * @param {number} [options.max] - Limit in the configured value unit.
   * @param {number} [options.intervalMs] - Allowed step in whole milliseconds.
   * @param {boolean} [options.signed] - Accept negative duration values.
   * @param {boolean} [options.nullable] - Allow an empty duration.
   * @param {Function} [options.translate] - Formats an editing message from its key and interpolation values.
   * @param {HTMLElement} [options.unitElement] - Existing element to use for the unit suffix.
   * @returns {btsUI.duration.Field} Segment editing and validation returned by duration.attach.
   */
  function attach(input, {
    unit = 'seconds',
    value = 0,
    min = 0,
    max = null,
    intervalMs = 1000,
    signed = false,
    nullable = false,
    translate = defaultText,
    unitElement,
  } = {}) {
    if (input.btsDuration) return input.btsDuration;
    const options = {unit, signed, nullable};
    // Default upper magnitude is 99 minutes, 59 seconds and 99 hundredths.
    const defaultLimit = (100 * scales.minutes - 10) / scales[unit];
    max ??= defaultLimit;
    min ??= signed ? -defaultLimit : 0;
    if (!Number.isSafeInteger(intervalMs) || intervalMs <= 0) throw new RangeError('Expected a positive whole number of milliseconds.');
    const fractionDigits = intervalMs % 1000 === 0 ? 0 : intervalMs % 100 === 0 ? 1 : intervalMs % 10 === 0 ? 2 : 3;
    const firstTick = Math.ceil(Math.round(min * scales[unit]) / intervalMs);
    const lastTick = Math.floor(Math.round(max * scales[unit]) / intervalMs);
    if (firstTick > lastTick) throw new RangeError('No interval value within the duration bounds.');
    // Include adjacent ticks since a whole-minute endpoint can format shorter.

    /**
     * Convert an interval tick to milliseconds.
     * @private
     * @param {number} tick - Interval index.
     * @returns {number}
     */
    function toMilliseconds(tick) {
      return tick * intervalMs;
    }
    const samples = [firstTick, lastTick, Math.min(firstTick + 1, lastTick), Math.max(lastTick - 1, firstTick)].map(toMilliseconds);

    /**
     * Retain the longer of two formatted samples.
     * @private
     * @param {string} a - Candidate formatted width sample.
     * @param {string} b - Candidate formatted width sample.
     * @returns {string}
     */
    function longerSample(a, b) {
      return a.length >= b.length ? a : b;
    }

    /**
     * Format a candidate width sample.
     * @private
     * @param {number} ms - Duration in milliseconds.
     * @returns {string}
     */
    function formatSample(ms) {
      return format(ms, {unit: 'milliseconds'});
    }
    const widest = samples.map(formatSample)
      .reduce(longerSample);

    input.type = 'text';
    for (const attr of ['min', 'max', 'step']) input.removeAttribute(attr);
    input.classList.add('duration-input');
    input.autocomplete = 'off';
    input.spellcheck = false;
    input.placeholder = '0:00';
    input.dataset.durationUnit = unit;
    const doc = input.ownerDocument, wrapper = doc.createElement('span');
    wrapper.className = 'duration-input-wrap bts-ui-duration-wrap';
    input.dataset.btsUi = 'duration';
    input.before(wrapper);
    wrapper.append(input);
    const suffix = unitElement || doc.createElement('span');
    suffix.classList.add('duration-input-unit');
    suffix.textContent = translate('minutes');
    if (!suffix.id) {
      let id;
      do {
        id = 'bts-duration-unit-' + ++unitSequence;
      } while (doc.getElementById(id));
      suffix.id = id;
    }
    wrapper.append(suffix);
    const descriptions = new Set((input.getAttribute('aria-describedby') || '').split(/\s+/).filter(Boolean));
    descriptions.add(suffix.id);
    input.setAttribute('aria-describedby', [...descriptions].join(' '));
    const intervalHint = translate('interval', {value: format(intervalMs, {unit: 'milliseconds'})});
    input.title = [translate('format'), intervalHint, translate('editing')].join(' ');

    /**
     * Test whether the numeric value and typed precision fit the interval.
     * @private
     * @param {number} number - Numeric value in the configured unit.
     * @param {string} [text=input.value] - Displayed or edited text.
     * @returns {boolean}
     */
    function onInterval(number, text = input.value) {
      const fraction = text.trim().split(/[,.]/)[1];
      return (fraction?.length || 0) <= fractionDigits && Math.round(number * scales[unit]) % intervalMs === 0;
    }

    /**
     * Read the displayed duration or NaN for an invalid draft.
     * @alias btsUI.duration.Field#read
     * @returns {(number|null)} Current value in the configured unit, null when empty is allowed, or NaN for an invalid draft.
     */
    const read = () => {
      const number = parse(input.value, options);
      return number === null || onInterval(number) ? number : NaN;
    };

    /**
     * Locate editable minute, second and fraction ranges.
     * @private
     * @returns {Array<Object>}
     */
    function segments() {
      const colon = input.value.indexOf(':');
      if (colon < 0) return [];
      const decimal = input.value.search(/[,.]/);
      return [
        {name: 'minutes', start: 0, end: colon},
        {name: 'seconds', start: colon + 1, end: decimal < 0 ? input.value.length : decimal},
        ...decimal < 0 ? [] : [{name: 'fraction', start: decimal + 1, end: input.value.length}],
      ];
    }

    /**
     * Find the editable segment containing the caret.
     * @private
     * @returns {(Object|undefined)}
     */
    function currentSegment() {
      const parts = segments(), position = input.selectionStart ?? 0;

      /**
       * Locate the segment ending at or after the caret.
       * @private
       * @param {Object} part - Editable segment with start and end offsets.
       * @returns {boolean}
       */
      function containsCaret(part) {
        return position <= part.end;
      }
      return parts.find(containsCaret) || parts.at(-1);
    }

    /**
     * Select a named duration segment in the native input.
     * @private
     * @param {string} name - Name identifying the requested item.
     * @returns {void}
     */
    function selectSegment(name) {
      /**
       * Match a segment by name.
       * @private
       * @param {Object} item - Option or segment model being considered.
       * @returns {boolean}
       */
      function matchesName(item) {
        return item.name === name;
      }
      const parts = segments(), part = parts.find(matchesName) || parts.at(-1);
      if (part) input.setSelectionRange(part.start, part.end);
    }

    /**
     * Update native validity and accessible error state.
     * @alias btsUI.duration.Field#validate
     * @returns {boolean} True when the current draft satisfies the configured range, interval and empty-value rules.
     */
    function validate() {
      const number = parse(input.value, options);
      const error = number === null ? '' : !Number.isFinite(number) ? translate('invalid') :
        min != null && number < min ? translate('min', {value: format(min, options)}) :
          max != null && number > max ? translate('max', {value: format(max, options)}) :
            !onInterval(number) ? intervalHint : '';
      input.setCustomValidity(error);
      if (error) {
        input.setAttribute('aria-invalid', 'true');
      } else {
        input.removeAttribute('aria-invalid');
      }
      return !error;
    }
    let previousEdit, editing = false, committed = input.value;

    /**
     * Format a value and preserve the current segment selection.
     * @alias btsUI.duration.Field#write
     * @param {number} number - Numeric value in the configured unit.
     * @returns {void}
     */
    function write(number) {
      /**
       * Identify the segment exactly covered by the native selection.
       * @private
       * @param {Object} part - Editable segment with start and end offsets.
       * @returns {boolean}
       */
      function isFullySelected(part) {
        return part.start !== part.end && input.selectionStart === part.start && input.selectionEnd === part.end;
      }
      const selected = input.ownerDocument?.activeElement === input && segments().find(isFullySelected);
      input.value = format(number, options);
      committed = input.value;
      const sample = input.value.length > widest.length ? input.value : widest;
      if (wrapper.dataset.widthSample !== sample) wrapper.dataset.widthSample = sample;
      validate();
      if (selected) selectSegment(selected.name);
    }

    /**
     * Restore a finite saved value or the configured initial value.
     * @alias btsUI.duration.Field#restore
     * @param {number} number - Numeric value in the configured unit.
     * @returns {void}
     */
    const restore = number => write(number == null || number === '' || !Number.isFinite(Number(number)) ? value : number);
    const control = input.btsDuration = {
      read,
      write,
      restore,
      validate,
      /**
       * Format a value with this field's unit and sign settings.
       * @alias btsUI.duration.Field#format
       * @param {number} number - Numeric value in the configured unit.
       * @returns {string} Duration text formatted in the unit configured for this field.
       */
      format: number => format(number, options),
      initial: value,
    };

    /**
     * Dispatch bubbling input and change events after a committed edit.
     * @private
     * @returns {void}
     */
    const emitChange = () => {
      const Event = input.ownerDocument.defaultView.Event;
      input.dispatchEvent(new Event('input', {bubbles: true}));
      input.dispatchEvent(new Event('change', {bubbles: true}));
    };

    /**
     * Step the active segment and clamp the result to valid interval ticks.
     * @private
     * @param {number} direction - Step direction, either 1 or -1.
     * @param {boolean} [minutes=false] - Whether to step the minutes segment.
     * @returns {boolean}
     */
    function step(direction, minutes = false) {
      if (input.disabled || input.readOnly || input.matches(':disabled')) return false;
      const number = parse(input.value, options);
      if (number === null || !Number.isFinite(number)) return false;
      const name = minutes ? 'minutes' : currentSegment()?.name || 'minutes';
      const ticks = name === 'minutes' ? Math.max(1, Math.round(60000 / intervalMs)) : 1;
      const current = Math.round(number * scales[unit]) / intervalMs;
      const next = direction > 0 ? Math.floor(current) + ticks : Math.ceil(current) - ticks;
      const bounded = Math.max(firstTick, Math.min(lastTick, next)) * intervalMs / scales[unit];
      write(bounded);
      selectSegment(name);
      if (bounded !== number) emitChange();
      return true;
    }
    const number = typeof module !== 'undefined' && module.exports ? require('./number') : btsUINumber;
    number.createStepper(input, {change: step, labels: [translate('increase'), translate('decrease')]});
    let pointerFocus = false, pointerStart = null;

    /**
     * Clear pending pointer-selection state.
     * @private
     * @returns {void}
     */
    const resetPointer = () => {
      pointerFocus = false;
      pointerStart = null;
    };

    /**
     * Record the press location before the browser places the caret.
     * @private
     * @param {PointerEvent} event - Event delivered by the browser.
     * @returns {void}
     */
    function rememberPointer(event) {
      pointerFocus = true;
      pointerStart = {x: event.clientX, y: event.clientY};
      // Clear an old highlight before the browser starts a possible text
      // drag; otherwise Chrome collapses it after our click handler.
      if (event.button === 0 && !event.shiftKey && input.selectionStart !== input.selectionEnd) {
        input.setSelectionRange(input.selectionStart, input.selectionStart);
      }
    }
    input.addEventListener('pointerdown', rememberPointer);
    input.addEventListener('blur', resetPointer);
    input.addEventListener('pointercancel', resetPointer);

    /**
     * Select minutes when focus enters from the keyboard.
     * @private
     * @returns {void}
     */
    function selectOnKeyboardFocus() {
      // A pointer must first place the caret where the user clicked.
      // Keyboard focus starts in the minutes part instead.
      if (!pointerFocus) selectSegment('minutes');
      pointerFocus = false;
    }
    input.addEventListener('focus', selectOnKeyboardFocus);

    /**
     * Select the clicked segment while preserving dragged text selections.
     * @private
     * @param {MouseEvent} event - Event delivered by the browser.
     * @returns {void}
     */
    function selectOnClick(event) {
      const dragged = pointerStart && Math.hypot(event.clientX - pointerStart.x, event.clientY - pointerStart.y) > 3;
      resetPointer();
      // Keep deliberate drag selections and Select All available for copying
      // or replacing the complete duration.
      if (event.button !== 0 || event.shiftKey || event.detail > 1 || dragged) return;
      const part = currentSegment();
      if (part) selectSegment(part.name);
    }
    input.addEventListener('click', selectOnClick);
    // A single keystroke may be the beginning of a valid value. A pasted
    // duration must already be complete, including its range and interval.

    /**
     * Test whether text is valid or can still become an allowed duration.
     * @private
     * @param {string} text - Displayed or edited text.
     * @param {boolean} complete - Whether the entire inserted value must already be valid.
     * @returns {boolean}
     */
    function acceptsEdit(text, complete) {
      if (text.startsWith('-') && !signed) return false;
      const value = parse(text, options);
      if (value === null) return true;
      if (Number.isFinite(value) && value >= min && value <= max && onInterval(value, text)) return true;
      if (complete) return false;
      const parts = /^(-?)(\d*)(?::(\d{0,2})(?:[,.](\d*))?)?$/.exec(text);
      if (!parts || Number(parts[3]) > 59) return false;
      const [, sign, minutes, seconds, fraction] = parts;
      const minuteMs = Number(minutes) * 60000;
      const low = sign ? -lastTick * intervalMs : firstTick * intervalMs;
      const high = sign ? -firstTick * intervalMs : lastTick * intervalMs;

      /**
       * Check whether the candidate millisecond range contains an allowed tick.
       * @private
       * @param {number} start - Boundary of the candidate range.
       * @param {number} end - Boundary of the candidate range.
       * @returns {boolean}
       */
      function possible(start, end) {
        return Math.ceil(Math.max(low, start) / intervalMs) <= Math.floor(Math.min(high, end) / intervalMs);
      }
      if (fraction !== undefined) {
        if (!fractionDigits || fraction.length > fractionDigits) return false;
        const start = minuteMs + Number(seconds) * 1000 + Number(fraction.padEnd(3, '0'));
        return possible(start, start + 10 ** (3 - fraction.length) - 1);
      }
      if (seconds === undefined) return minuteMs <= high;
      const start = minuteMs + Number(seconds) * 1000;
      if (possible(start, start + 999)) return true;
      if (seconds.length < 2) {
        const tens = Number(seconds || 0) * 10;
        return possible(minuteMs + tens * 1000, minuteMs + (seconds ? Math.min(60, tens + 10) : 60) * 1000 - 1);
      }
      return false;
    }

    /**
     * Remember the displayed value at the start of editing.
     * @private
     * @returns {void}
     */
    function rememberCommitted() {
      committed = input.value;
    }
    input.addEventListener('focus', rememberCommitted);

    /**
     * Restore the committed duration if focus leaves an invalid edit.
     * @private
     * @returns {void}
     */
    function finishEdit() {
      if (editing && !validate()) {
        input.value = committed;
        validate();
      }
      editing = false;
    }
    input.addEventListener('blur', finishEdit);

    /**
     * Check a proposed insertion before it changes the text.
     * @private
     * @param {InputEvent} event - Event delivered by the browser.
     * @returns {void}
     */
    function checkProposedEdit(event) {
      if (input.disabled || input.readOnly) return;
      editing = true;
      const start = input.selectionStart, end = input.selectionEnd;
      previousEdit = {value: input.value, start, end};
      if (!event.inputType.startsWith('insert') || event.isComposing) return;
      const data = event.data ?? event.dataTransfer?.getData('text/plain');
      if (data == null) return;
      const typing = event.inputType === 'insertText';
      if (typing && data === ':' && input.value.includes(':')) {
        event.preventDefault();
        selectSegment('seconds');
        return;
      }
      const replaceMinutes = typing && /^\d+$/.test(data) && start === 0 && end === input.value.length;
      const candidate = replaceMinutes ? data + ':00' : input.value.slice(0, start) + data + input.value.slice(end);
      if (!(replaceMinutes ? acceptsEdit(data, false) : acceptsEdit(candidate, !typing || data.length > 1))) {
        event.preventDefault();
        return;
      }
      if (replaceMinutes) {
        event.preventDefault();
        input.value = candidate;
        input.setSelectionRange(data.length, data.length);
        input.dispatchEvent(new input.ownerDocument.defaultView.Event('input', {bubbles: true}));
      }
    }
    input.addEventListener('beforeinput', checkProposedEdit);

    /**
     * Roll back an insertion that cannot become a valid duration.
     * @private
     * @param {InputEvent} event - Event delivered by the browser.
     * @returns {void}
     */
    function checkInsertedText(event) {
      if (!previousEdit || event.isComposing || !event.inputType?.startsWith('insert')) return;
      if (!acceptsEdit(input.value, event.inputType !== 'insertText')) {
        input.value = previousEdit.value;
        input.setSelectionRange(previousEdit.start, previousEdit.end);
        event.stopImmediatePropagation();
        validate();
      }
      previousEdit = null;
    }
    input.addEventListener('input', checkInsertedText, true);
    input.addEventListener('input', validate);

    /**
     * Commit valid text or suppress and revert an invalid change.
     * @private
     * @param {Event} event - Event delivered by the browser.
     * @returns {void}
     */
    function commitEdit(event) {
      if (validate()) {
        write(read());
      } else if (editing) {
        event.stopImmediatePropagation();
        input.value = committed;
        validate();
      }
    }
    input.addEventListener('change', commitEdit, true);

    /**
     * Move between segments, step a value or commit with Enter.
     * @private
     * @param {KeyboardEvent} event - Event delivered by the browser.
     * @returns {void}
     */
    function navigateSegments(event) {
      if (event.altKey || event.ctrlKey || event.metaKey || input.disabled || input.readOnly || event.isComposing) return;
      const part = currentSegment();
      if (part && !event.shiftKey && ['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) {
        event.preventDefault();

        /**
         * Match the currently selected segment by name.
         * @private
         * @param {Object} item - Option or segment model being considered.
         * @returns {boolean}
         */
        const matchesSegment = item => item.name === part.name;
        const parts = segments(), index = parts.findIndex(matchesSegment);
        const next = event.key === 'Home' ? 0 : event.key === 'End' ? parts.length - 1 :
          Math.max(0, Math.min(parts.length - 1, index + (event.key === 'ArrowRight' ? 1 : -1)));
        selectSegment(parts[next].name);
        return;
      }
      if (event.key === 'Enter' && !input.form) {
        event.preventDefault();
        if (!validate()) {
          input.reportValidity();
          return;
        }
        write(read());
        if (part) selectSegment(part.name);
        emitChange();
        return;
      }
      if (!['ArrowUp', 'ArrowDown'].includes(event.key)) return;
      if (step(event.key === 'ArrowUp' ? 1 : -1, event.shiftKey)) event.preventDefault();
    }
    input.addEventListener('keydown', navigateSegments);
    write(value);
    input.defaultValue = input.value;

    /**
     * Revalidate once the native reset action has finished.
     * @private
     * @param {Event} event - Event delivered by the browser.
     * @returns {void}
     */
    function afterReset(event) {
      /**
       * Restore editing and validation state after the browser resets the field.
       * @private
       * @returns {void}
       */
      function restoreEditingState() {
        if (event.defaultPrevented) return;
        editing = false;
        previousEdit = null;
        committed = input.value;
        validate();
      }
      queueMicrotask(restoreEditingState);
    }
    input.form?.addEventListener('reset', afterReset);
    return control;
  }
  return {attach, parse, format};
})();

if (typeof module !== 'undefined' && module.exports) module.exports = btsUIDuration;
