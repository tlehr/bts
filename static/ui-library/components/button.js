/* eslint-env browser */
/* global btsUIIcons */
'use strict';

/**
 * Native button creation and presentation.
 * @namespace btsUI.button
 */
var btsUIButton = {

  /**
   * Apply a button variant without replacing the native control.
   * @alias btsUI.button.enhance
   * @param {HTMLElement} button - Control that initiates the action.
   * @param {string} [variant] - Presentation variant.
   * @returns {HTMLButtonElement} The configured native button.
   */
  enhance(button, variant = button.type === 'submit' ? 'primary' : 'default') {
    if (button.tagName !== 'BUTTON') throw new TypeError('Expected a button element.');
    button.classList.add('bts-ui-button');
    button.dataset.btsUi = 'button';
    button.dataset.variant = variant;
    return button;
  },
  // Inline actions may already carry drag handlers and identity attributes.
  // Enhance the existing element to retain those bindings during live updates.

  /**
   * Attach an inline action to an existing keyboard or drag target.
   * @alias btsUI.button.inline
   * @param {HTMLElement} node - Element to update or insert.
   * @param {Object} options - Configuration for this operation.
   * @param {(string|Node)} [options.icon] - Registered icon name or existing symbol node.
   * @param {string} [options.label] - Human-readable control label.
   * @param {string} [options.size] - Named component size.
   * @param {boolean} [options.showLabel] - Display this part of the control.
   * @returns {HTMLElement} The component element.
   */
  inline(node, {icon, label, size = 'small', showLabel = false}) {
    const icons = typeof module !== 'undefined' && module.exports ? require('./icons') : btsUIIcons;
    if (node.dataset.btsUi !== 'inline-action') {
      node.dataset.btsUi = 'inline-action';
      if (!node.matches('button,a[href]')) {
        node.tabIndex = 0;
        node.setAttribute('role', 'button');

        /**
         * Activate the inline action with Enter or Space.
         * @private
         * @param {KeyboardEvent} event - Event delivered by the browser.
         * @returns {void}
         */
        const activateFromKeyboard = (event) => {
          if (!['Enter', ' '].includes(event.key)) return;
          event.preventDefault();
          event.stopPropagation();
          if (node.getAttribute('aria-disabled') !== 'true') node.click();
        };
        node.addEventListener('keydown', activateFromKeyboard);
      }
    }
    if (node.dataset.size !== size) node.dataset.size = size;
    if (node.getAttribute('aria-label') !== label) node.setAttribute('aria-label', label);
    if (!icon) return node;
    if (node.firstElementChild?.getAttribute('data-icon') !== icon) {
      const mark = icons.create(icon, node.ownerDocument);
      mark.classList.add('ico');
      node.replaceChildren(mark);
    }
    const last = node.lastElementChild;
    let caption = last?.classList.contains('bts-ui-button-label') ? last : null;
    if (showLabel) {
      if (!caption) {
        caption = node.ownerDocument.createElement('span');
        caption.className = 'bts-ui-button-label';
        node.append(caption);
      }
      if (caption.textContent !== label) caption.textContent = label;
    } else caption?.remove();
    return node;
  },

  /**
   * Replace the currently displayed action icon.
   * @alias btsUI.button.setIcon
   * @param {HTMLElement} button - Control that initiates the action.
   * @param {string} name - Name identifying the requested item.
   * @returns {void}
   */
  setIcon(button, name) {
    const previous = button.querySelector('svg[data-icon]');
    if (!previous || previous.dataset.icon === name) return;
    const icons = typeof module !== 'undefined' && module.exports ? require('./icons') : btsUIIcons;
    previous.replaceWith(icons.create(name, button.ownerDocument));
  },

  /**
   * Update the caption or accessible name of an icon-only action.
   * @alias btsUI.button.setLabel
   * @param {HTMLElement} button - Control that initiates the action.
   * @param {string} label - Human-readable control label.
   * @returns {void}
   */
  setLabel(button, label) {
    const caption = button.querySelector('.bts-ui-button-label');
    if (caption) {
      if (caption.textContent !== label) caption.textContent = label;
    } else if (!button.classList.contains('bts-ui-icon-button') && !button.querySelector('svg')) {
      if (button.textContent !== label) button.textContent = label;
    } else {
      if (button.getAttribute('aria-label') !== label) button.setAttribute('aria-label', label);
      if (button.title !== label) button.title = label;
    }
  },

  /**
   * Style the browser's native file selector.
   * @alias btsUI.button.enhanceFileInput
   * @param {HTMLInputElement} input - Native input being enhanced.
   * @returns {HTMLInputElement} The enhanced native input.
   */
  enhanceFileInput(input) {
    if (!input.matches('input[type=file]')) throw new TypeError('Expected a file input.');
    if (input.dataset.btsUi !== 'file') input.dataset.btsUi = 'file';
    if (!input.classList.contains('bts-ui-file-input')) input.classList.add('bts-ui-file-input');
    return input;
  },

  /**
   * Create a button in its parent's document and append it.
   * @alias btsUI.button.append
   * @param {(HTMLElement|DocumentFragment)} parent - Parent receiving the new element.
   * @param {Object} options - Configuration for this component.
   * @param {string} [options.label] - Human-readable control label.
   * @param {string} [options.type] - Native HTML button type.
   * @param {string} [options.variant] - Presentation variant.
   * @param {(string|Node)} [options.icon] - Registered icon name or existing symbol node.
   * @param {boolean} [options.iconOnly] - Render the action using just its symbol and accessible name.
   * @param {boolean} [options.disabled] - Disable user interaction.
   * @returns {HTMLButtonElement} The configured native button.
   */
  append(parent, options) {
    const button = btsUIButton.create({...options, document: parent.ownerDocument});
    parent.append(button);
    return button;
  },

  /**
   * Create a labelled native button with optional icon and action variant.
   * @alias btsUI.button.create
   * @param {Object} options - Configuration for this operation.
   * @param {string} [options.name] - Name identifying the requested item.
   * @param {Document} [options.document] - Document in which to create or locate nodes.
   * @param {string} options.label - Human-readable control label.
   * @param {(string|Node)} [options.icon] - Registered icon name or existing symbol node.
   * @param {boolean} [options.iconOnly] - Render the action using just its symbol and accessible name.
   * @param {boolean} [options.compact] - Use the compact presentation.
   * @param {string} [options.size] - Named component size.
   * @param {string} [options.variant] - Presentation variant.
   * @param {string} [options.type] - Native HTML button type.
   * @param {boolean} [options.disabled] - Disable user interaction.
   * @returns {HTMLButtonElement} The configured native button.
   */
  create({
    name,
    document: doc = globalThis.document,
    label,
    icon,
    iconOnly = false,
    compact = false,
    size,
    variant = 'default',
    type = 'button',
    disabled = false,
  }) {
    if (!label || !label.trim()) throw new TypeError('A button needs a label.');
    if (iconOnly && !icon) throw new TypeError('An icon button needs an icon.');
    const button = doc.createElement('button');
    button.type = type;
    if (name) button.name = name;
    button.disabled = disabled;
    btsUIButton.enhance(button, variant);
    if (size) button.dataset.size = size;
    if (compact) button.classList.add('bts-ui-button-compact');
    const icons = typeof module !== 'undefined' && module.exports ? require('./icons') : btsUIIcons;
    if (icon) {
      const mark = doc.createElement('span');
      mark.setAttribute('aria-hidden', 'true');
      if (typeof icon === 'string') {
        mark.append(icons.create(icon, doc));
      } else {
        mark.append(icon);
      }
      button.append(mark);
    }
    if (iconOnly) {
      button.classList.add('bts-ui-icon-button');
      button.setAttribute('aria-label', label);
      button.title = label;
    } else {
      const caption = doc.createElement('span');
      caption.className = 'bts-ui-button-label';
      caption.textContent = label;
      button.append(caption);
    }
    if (variant === 'playback') {
      const status = doc.createElement('span');
      status.className = 'bts-ui-playback-status';
      status.setAttribute('aria-hidden', 'true');
      for (const name of ['clock', 'check', 'close']) status.append(icons.create(name, doc));
      button.append(status);
    }
    if (variant === 'choice') button.append(icons.create('down', doc));
    return button;
  },
};

if (typeof module !== 'undefined' && module.exports) module.exports = btsUIButton;
