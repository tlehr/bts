/* eslint-env browser */
/* global btsUISwitch, btsUIButton, btsUIIcons, btsUIDropdown, btsUINumber, btsUIDuration, btsUIText, btsUILayout, btsUIDialog, btsUINative, btsUIBattery, btsUIReadouts */
/* exported btsUI */
'use strict';

// Public entry point. The library never reads storage or application state.

/**
 * Assemble the public component namespace.
 * @namespace btsUI
 * @returns {Object}
 */
var btsUI = (() => {
  const switchComponent = typeof module !== 'undefined' && module.exports ? require('./components/switch') : btsUISwitch;

  /**
   * Toggle diagnostic highlighting for one document.
   * @alias btsUI.setHighlight
   * @param {boolean} enabled - Whether to enable the requested state.
   * @param {Document} [doc=globalThis.document] - Document in which to create or locate nodes.
   * @returns {void}
   */
  function setHighlight(enabled, doc = globalThis.document) {
    doc.documentElement.toggleAttribute('data-bts-ui-highlight', !!enabled);
  }

  /**
   * Read the diagnostic highlight state.
   * @alias btsUI.isHighlighted
   * @param {Document} [doc=globalThis.document] - Document in which to create or locate nodes.
   * @returns {boolean} True when diagnostic highlighting is enabled for the document.
   */
  function isHighlighted(doc = globalThis.document) {
    return doc.documentElement.hasAttribute('data-bts-ui-highlight');
  }
  const button = typeof module !== 'undefined' && module.exports ? require('./components/button') : btsUIButton;
  const icons = typeof module !== 'undefined' && module.exports ? require('./components/icons') : btsUIIcons;
  const Dropdown = typeof module !== 'undefined' && module.exports ? require('./components/dropdown') : btsUIDropdown;
  const number = typeof module !== 'undefined' && module.exports ? require('./components/number') : btsUINumber;
  const duration = typeof module !== 'undefined' && module.exports ? require('./components/duration') : btsUIDuration;
  const text = typeof module !== 'undefined' && module.exports ? require('./components/text') : btsUIText;
  const layout = typeof module !== 'undefined' && module.exports ? require('./components/layout') : btsUILayout;
  const dialog = typeof module !== 'undefined' && module.exports ? require('./components/dialog') : btsUIDialog;
  const native = typeof module !== 'undefined' && module.exports ? require('./components/native') : btsUINative;
  const battery = typeof module !== 'undefined' && module.exports ? require('./components/battery') : btsUIBattery;
  const readouts = typeof module !== 'undefined' && module.exports ? require('./components/readouts') : btsUIReadouts;
  return {
    ...readouts,
    battery,
    native,
    dialog,
    ...layout,
    text,
    duration,
    number,
    Dropdown,
    icons,
    button,
    switch: switchComponent,
    setHighlight,
    isHighlighted,
  };
})();

if (typeof module !== 'undefined' && module.exports) module.exports = btsUI;
