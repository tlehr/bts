/* eslint-env browser */
'use strict';

/**
 * Build the text-control enhancement and observation API.
 * @namespace btsUI.text
 * @returns {Object}
 */
var btsUIText = (() => {
  const types = new Set(['text', 'password', 'search', 'email', 'tel', 'url']);

  /**
   * Check whether the current element is a supported text field.
   * @private
   * @param {HTMLElement} field - Native form control to inspect.
   * @returns {boolean}
   */
  function supported(field) {
    return field.tagName === 'TEXTAREA' || field.tagName === 'INPUT' && types.has(field.type);
  }

  /**
   * Apply text styling to an existing input or textarea.
   * @alias btsUI.text.enhance
   * @param {HTMLElement} field - Native form control to inspect.
   * @returns {HTMLElement} The component element.
   */
  function enhance(field) {
    if (!supported(field)) throw new TypeError('Expected a native text field.');
    if (!field.classList.contains('bts-ui-text')) field.classList.add('bts-ui-text');
    if (field.dataset.btsUi !== 'text') field.dataset.btsUi = 'text';
    return field;
  }

  /**
   * Enhance text fields in a subtree and monitor subsequent changes.
   * @alias btsUI.text.observe
   * @param {HTMLElement} root - Root of the managed subtree.
   * @param {Object} [options={}] - Configuration for this operation.
   * @param {Object} [options.native] - Optional native-control enhancer with a sync method.
   * @returns {Function} Call this function to disconnect the observer.
   */
  function observe(root, {native} = {}) {
    const selector = native ? 'input,textarea,select' : 'input,textarea';

    /**
     * Reconcile control ownership after an input type or role change.
     * @private
     * @param {HTMLElement} field - Native form control to inspect.
     * @returns {void}
     */
    function sync(field) {
      if (native) native.sync(field);
      const owner = field.dataset.btsUi;
      if (supported(field) && (!owner || owner === 'text') && !field.closest('[data-bts-ui=dropdown]')) {
        enhance(field);
      } else if (owner === 'text' || field.classList.contains('bts-ui-text')) {
        field.classList.remove('bts-ui-text');
        if (owner === 'text') {
          delete field.dataset.btsUi;
          native?.sync(field);
        }
      }
    }

    /**
     * Enhance a newly attached text field or its eligible descendants.
     * @private
     * @param {HTMLElement} node - Element to update or insert.
     * @returns {void}
     */
    function visit(node) {
      if (node.nodeType !== 1 || !root.contains(node)) return;
      if (node.matches(selector)) {
        sync(node);
      } else {
        if (node.childElementCount) node.querySelectorAll(selector).forEach(sync);
      }
    }
    visit(root);

    /**
     * Process mutations once per outermost newly added subtree.
     * @private
     * @param {Array<MutationRecord>} records - DOM mutations since the previous delivery.
     * @returns {void}
     */
    function handleMutations(records) {
      const added = new Set();
      for (const record of records) {
        if (record.type === 'attributes') {
          if (record.target.matches(selector)) sync(record.target);
        }
        else for (const node of record.addedNodes) {
          if (node.nodeType === 1 && (node.childElementCount || node.matches(selector))) added.add(node);
        }
      }
      for (const node of added) {
        let parent = node.parentElement;
        while (parent && !added.has(parent)) parent = parent.parentElement;
        if (!parent) visit(node);
      }
    }
    const observer = new root.ownerDocument.defaultView.MutationObserver(handleMutations);
    observer.observe(root, {childList: true, subtree: true, attributes: true, attributeFilter: native ? ['type', 'role'] : ['type']});

    /**
     * Stop observing further changes.
     * @private
     * @returns {void}
     */
    function disconnect() {
      return observer.disconnect();
    }
    return disconnect;
  }
  return {enhance, observe};
})();

if (typeof module !== 'undefined' && module.exports) module.exports = btsUIText;
