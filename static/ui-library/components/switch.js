/* eslint-env browser */
/* exported btsUISwitch */
'use strict';

// No application dependencies: labels, form submission and persistence belong
// to the caller. Enhancing an input preserves its identity and event handlers.

/**
 * Build the native checkbox switch API.
 * @namespace btsUI.switch
 * @returns {Object}
 */
var btsUISwitch = (() => {
  /**
   * Enhance an existing checkbox while retaining its native semantics.
   * @alias btsUI.switch.enhance
   * @param {HTMLInputElement} input - Native input being enhanced.
   * @returns {HTMLInputElement} The enhanced native input.
   */
  function enhance(input) {
    if (input.tagName !== 'INPUT' || input.type !== 'checkbox') throw new TypeError('A switch requires a checkbox input.');
    input.classList.add('bts-ui-switch');
    input.setAttribute('role', 'switch');
    input.dataset.btsUi = 'switch';
    return input;
  }

  /**
   * Change the visual paused state without disabling the switch.
   * @alias btsUI.switch.setPaused
   * @param {HTMLInputElement} input - Native input being enhanced.
   * @param {boolean} paused - Whether to display the paused state.
   * @returns {HTMLInputElement} The enhanced native input.
   */
  function setPaused(input, paused) {
    if (input.dataset.btsUi !== 'switch') enhance(input);
    input.toggleAttribute('data-paused', !!paused);
    return input;
  }

  /**
   * Create a native switch with its checked and reset defaults.
   * @alias btsUI.switch.create
   * @param {Object} [options={}] - Configuration for this operation.
   * @param {Document} [options.document] - Document in which to create or locate nodes.
   * @param {string} [options.id] - Element identifier for accessible references.
   * @param {string} [options.name] - Name identifying the requested item.
   * @param {string} [options.label] - Human-readable control label.
   * @param {string} [options.describedBy] - Space-separated IDs of descriptive elements.
   * @param {boolean} [options.checked] - Initial checked state.
   * @param {boolean} [options.disabled] - Disable user interaction.
   * @param {boolean} [options.paused] - Whether to display the paused state.
   * @returns {HTMLInputElement} The enhanced native input.
   */
  function create({
    document: doc = globalThis.document,
    id,
    name,
    label,
    describedBy,
    checked = false,
    disabled = false,
    paused = false,
  } = {}) {
    const input = doc.createElement('input');
    input.type = 'checkbox';
    if (id) input.id = id;
    if (name) input.name = name;
    if (label) input.setAttribute('aria-label', label);
    if (describedBy) input.setAttribute('aria-describedby', describedBy);
    input.checked = input.defaultChecked = !!checked;
    input.disabled = !!disabled;
    return setPaused(input, paused);
  }
  return {create, enhance, setPaused};
})();

if (typeof module !== 'undefined' && module.exports) module.exports = btsUISwitch;
