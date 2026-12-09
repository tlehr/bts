/* eslint-env browser */
/* global btsUIButton, btsUIText, btsUIIcons */
'use strict';

// Shared lifecycle for editable dialogs. Match-specific actions stay with the caller.

/**
 * Edit tracking and operation guards returned by dialog.create.
 * @interface btsUI.dialog.FormController
 */

/**
 * Build the dialog presentation and form lifecycle API.
 * @namespace btsUI.dialog
 * @returns {Object}
 */
var btsUIDialog = (() => {
  const commonJS = typeof module !== 'undefined' && module.exports;
  const button = commonJS ? require('./button') : btsUIButton;
  const textField = commonJS ? require('./text') : btsUIText;
  const icons = commonJS ? require('./icons') : btsUIIcons;
  const instances = new WeakMap();
  let confirmation = null, confirmationSequence = 0;

  /**
   * Create containers for contextual actions, primary actions and hints.
   * @alias btsUI.dialog.actions
   * @param {HTMLElement} footer - Dialog footer that receives the action groups.
   * @param {Object} [options={}] - Configuration for this operation.
   * @param {string} [options.hintId] - Element identifier for accessible references.
   * @returns {{context: HTMLElement, main: HTMLElement, hint: HTMLElement}} Insertion points for contextual actions, main actions and status text.
   */
  function actions(footer, {hintId} = {}) {
    const doc = footer.ownerDocument;
    footer.dataset.btsUi = 'dialog-actions';
    const context = doc.createElement('div'), main = doc.createElement('div'), hint = doc.createElement('p');
    context.className = 'dialog-actions-context';
    main.className = 'dialog-actions-main';
    hint.className = 'dialog-actions-hint';
    hint.id = hintId || 'bts-actions-hint-' + ++confirmationSequence;
    hint.setAttribute('role', 'status');
    footer.append(context, main, hint);
    return {context, main, hint};
  }

  /**
   * Append a labelled native dialog and expose its content and actions.
   * @alias btsUI.dialog.frame
   * @param {HTMLElement} owner - Container that owns the component.
   * @param {Object} options - Configuration for this operation.
   * @param {string} options.title - Heading or tooltip text.
   * @param {string} [options.id] - Element identifier for accessible references.
   * @param {string} [options.icon] - Name in the shared icon registry.
   * @param {string} [options.className] - Additional CSS classes.
   * @param {string} [options.contentClass] - Additional classes for this part of the component.
   * @param {string} [options.size] - Named component size.
   * @param {string} [options.closeLabel] - Accessible label for this action.
   * @param {boolean} [options.withForm] - Wrap dialog contents in a native form.
   * @returns {{dialog: HTMLDialogElement, close: HTMLButtonElement, heading: HTMLElement, caption: HTMLElement, form: (HTMLFormElement|null), content: HTMLElement, footer: HTMLElement}} The appended dialog, its controls and content slots. The form is null when withForm is false.
   */
  function frame(owner, {title, id, icon, className, contentClass, size, closeLabel = 'Schließen', withForm = true}) {
    const doc = owner.ownerDocument;
    const dialog = doc.createElement('dialog');
    dialog.dataset.btsUi = 'dialog';
    if (className) dialog.className = className;
    if (size) dialog.dataset.size = size;

    const header = doc.createElement('header');
    header.className = 'bts-ui-dialog-heading dialog-heading';
    const heading = doc.createElement('h2');
    heading.id = id || 'bts-ui-dialog-title-' + ++confirmationSequence;
    dialog.setAttribute('aria-labelledby', heading.id);
    if (icon) heading.append(icons.create(icon, doc));
    const caption = doc.createElement('span');
    caption.textContent = title;
    heading.append(caption);
    const close = button.create({document: doc, label: closeLabel, icon: 'close', iconOnly: true, variant: 'header'});
    header.append(heading, close);
    dialog.append(header);

    const form = withForm ? doc.createElement('form') : null;
    if (form) dialog.append(form);
    const content = doc.createElement('div');
    content.className = 'bts-ui-dialog-content' + (contentClass ? ' ' + contentClass : '');
    const footer = doc.createElement('footer');
    footer.className = 'bts-ui-dialog-footer ls-dialog-footer';
    (form || dialog).append(content, footer);
    doc.body.append(dialog);
    return {dialog, close, heading, caption, form, content, footer};
  }
  // The caller owns focus and dismissal when a dialog participates in a routing stack.

  /**
   * Append a backdrop for a caller-managed dialog.
   * @alias btsUI.dialog.overlay
   * @param {HTMLElement} owner - Container that owns the component.
   * @param {Object} options - Configuration for this operation.
   * @param {string} [options.className] - Additional CSS classes.
   * @param {Function} [options.dismiss] - Called when the user requests dismissal.
   * @returns {HTMLDivElement} The backdrop appended to the owner.
   */
  function overlay(owner, {className = '', dismiss}) {
    const node = owner.ownerDocument.createElement('div');
    node.className = ('dialog_bg ' + className).trim();
    node.dataset.btsUi = 'overlay';

    /**
     * Dismiss only when the backdrop itself receives the click.
     * @private
     * @param {MouseEvent} event - Event delivered by the browser.
     * @returns {void}
     */
    const dismissBackdrop = event => {
      if (event.target === node) dismiss();
    };
    if (dismiss) node.addEventListener('click', dismissBackdrop);
    owner.append(node);
    return node;
  }

  /**
   * Create the labelled panel inside a caller-managed overlay.
   * @alias btsUI.dialog.panel
   * @param {HTMLElement} overlay - Backdrop that owns the dialog panel.
   * @param {Object} options - Configuration for this operation.
   * @param {string} options.label - Human-readable control label.
   * @param {string} [options.className] - Additional CSS classes.
   * @returns {HTMLDivElement} The dialog panel appended to the backdrop.
   */
  function panel(overlay, {label, className = ''}) {
    const node = overlay.ownerDocument.createElement('div');
    node.className = ('dialog ' + className).trim();
    node.dataset.btsUi = 'dialog-panel';
    node.setAttribute('role', 'dialog');
    node.setAttribute('aria-modal', 'true');
    node.setAttribute('aria-label', label);
    overlay.append(node);
    return node;
  }

  /**
   * Center a managed overlay and give its existing panel the shared dialog appearance.
   * @param {HTMLElement} panel - Mounted dialog panel.
   * @param {string} [size] - Optional compact width.
   * @returns {void}
   */
  function centerPanel(panel, size) {
    panel.parentElement.dataset.variant = 'centered';
    panel.dataset.variant = 'centered';
    if (size) panel.dataset.size = size;
  }

  /**
   * Create a centered panel with a fixed heading and scrollable document content.
   * @param {HTMLElement} overlay - Existing backdrop that owns the dialog.
   * @param {Object} options - Panel title, CSS hook, size and dismissal handler.
   * @param {string} options.title - Accessible title and visible heading.
   * @param {string} options.className - Application hook for the panel.
   * @param {string} options.size - Named panel width.
   * @param {Function} options.dismiss - Close the owning dialog.
   * @returns {HTMLElement} Container for the document and its actions.
   */
  function documentPanel(overlay, {title, className, size, dismiss}) {
    const node = panel(overlay, {label:title, className});
    centerPanel(node, size);
    const doc = node.ownerDocument;
    const header = doc.createElement('header');
    header.className = 'bts-ui-dialog-heading';
    const heading = doc.createElement('h3');
    heading.textContent = title;
    const close = button.create({document:doc, label:'Schließen', icon:'close', iconOnly:true, variant:'header'});
    close.addEventListener('click', dismiss);
    header.append(heading, close);
    const content = doc.createElement('div');
    content.className = 'bts-ui-document-body';
    node.append(header, content);
    return content;
  }

  /**
   * Cancel the pending confirmation belonging to the specified owner.
   * @alias btsUI.dialog.dismissConfirmation
   * @param {HTMLElement} owner - Container that owns the component.
   * @returns {void}
   */
  function dismissConfirmation(owner) {
    if (confirmation && (!owner || confirmation.owner === owner || owner.contains(confirmation.owner))) confirmation.finish(false);
  }

  /**
   * Ask for confirmation and restore focus after the decision.
   * @alias btsUI.dialog.confirm
   * @param {Object} options - Configuration for this operation.
   * @param {HTMLElement} options.owner - Container that owns the component.
   * @param {string} options.title - Heading or tooltip text.
   * @param {string} options.message - Explanatory text shown to the user.
   * @param {string} options.confirmLabel - Accessible label for this action.
   * @param {string} [options.cancelLabel] - Cancel button text, required unless acknowledge is enabled.
   * @param {boolean} [options.danger] - Show the corresponding confirmation appearance.
   * @param {boolean} [options.warning] - Show the corresponding confirmation appearance.
   * @param {HTMLElement} [options.returnFocus] - Element to focus after dismissal.
   * @param {Object} [options.verification] - Verification label and exact value required to accept.
   * @param {boolean} [options.acknowledge] - Present an acknowledgement with a single action.
   * @returns {Promise<boolean>} Resolves to true only when accepted.
   */
  function confirm(options) {
    return decision(options);
  }

  /**
   * Request a nonempty reason and restore focus on dismissal.
   * @alias btsUI.dialog.reason
   * @param {Object} options - Confirmation options including owner, title, message and confirmLabel.
   * @param {string} [options.label] - Label for the required text field.
   * @returns {Promise<string|null>} Trimmed input on acceptance or null on dismissal.
   */
  function reason(options) {
    return decision({cancelLabel:'Abbrechen', ...options}, options.label || 'Begründung');
  }

  /**
   * Run the shared modal lifecycle and validate its optional input.
   * @param {Object} options - Dialog presentation and verification requirements.
   * @param {string} [reasonLabel] - Label when collecting free text.
   * @returns {Promise<boolean|string|null>} User decision or requested text.
   */
  function decision({
    owner,
    title,
    message,
    confirmLabel,
    cancelLabel,
    danger = false,
    warning = false,
    returnFocus,
    verification,
    acknowledge = false,
  }, reasonLabel) {
    if (!owner?.isConnected || confirmation?.owner === owner) return Promise.resolve(reasonLabel ? null : false);
    dismissConfirmation();
    const document = owner.ownerDocument, previousFocus = returnFocus || document.activeElement;
    const dialog = document.createElement('dialog');
    dialog.className = 'bts-confirm-dialog';
    dialog.dataset.btsUi = 'confirmation';
    dialog.setAttribute('role', 'alertdialog');
    dialog.setAttribute('aria-modal', 'true');
    const sequence = ++confirmationSequence;
    const heading = document.createElement('h2');
    heading.className = 'bts-confirm-heading';
    heading.id = 'bts-confirm-title-' + sequence;
    const caption = document.createElement('span');
    caption.className = 'bts-confirm-title';
    caption.textContent = title;
    heading.append(caption);
    const content = document.createElement('div');
    content.className = 'bts-confirm-content';
    content.id = 'bts-confirm-content-' + sequence;
    content.tabIndex = 0;
    dialog.setAttribute('aria-labelledby', heading.id);
    dialog.setAttribute('aria-describedby', content.id);
    // Render paragraphs and bullet lists as text, never as supplied HTML.
    for (const paragraph of message.split(/\n\n+/)) {
      const lines = paragraph.split('\n');

      /**
       * Detect a bullet line in the confirmation message.
       * @private
       * @param {string} line - One line of the supplied message.
       * @returns {boolean}
       */
      const isBulletLine = (line) => {
        return line.startsWith('• ');
      };
      if (lines.every(isBulletLine)) {
        const list = document.createElement('ul');
        for (const line of lines) {
          const item = document.createElement('li');
          item.textContent = line.slice(2);
          list.append(item);
        }
        content.append(list);
      } else {
        const text = document.createElement('p');
        text.textContent = paragraph;
        content.append(text);
      }
    }
    const footer = document.createElement('div');
    footer.className = 'bts-confirm-actions';
    const cancel = acknowledge ? null : button.create({document, label: cancelLabel});
    cancel?.classList.add('bts-confirm-cancel');
    const accept = button.create({document, label: confirmLabel, variant: danger ? 'danger' : warning ? 'warning' : 'primary'});
    accept.classList.add('bts-confirm-accept');
    let verificationInput;
    if (verification || reasonLabel) {
      const label = document.createElement('label');
      label.className = 'bts-confirm-verification-label';
      label.textContent = reasonLabel || verification.label;
      verificationInput = document.createElement('input');
      verificationInput.type = 'text';
      verificationInput.id = 'bts-confirm-verification-' + sequence;
      verificationInput.className = 'bts-confirm-verification';
      textField.enhance(verificationInput);
      verificationInput.autocomplete = 'off';
      verificationInput.spellcheck = false;
      verificationInput.required = true;
      label.htmlFor = verificationInput.id;
      content.append(label, verificationInput);
      accept.disabled = true;
    }
    if (danger || warning) {
      const appearance = danger ? 'is-danger' : 'is-warning';
      dialog.classList.add(appearance);
      accept.classList.add(appearance);
      const icon = icons.create('alert', document);
      icon.classList.add('bts-confirm-warning');
      heading.prepend(icon);
    }
    const firstControl = reasonLabel ? verificationInput : acknowledge ? accept : cancel;
    firstControl.autofocus = true;
    if (!acknowledge) footer.append(cancel);
    footer.append(accept);
    dialog.append(heading, content, footer);
    let resolve, completed = false;

    /**
     * Capture the resolver for the eventual user decision.
     * @private
     * @param {Function} done - Promise resolver for the user's decision.
     * @returns {void}
     */
    function captureResolver(done) {
      resolve = done;
    }
    const promise = new Promise(captureResolver);
    const lifetime = new document.defaultView.AbortController(), {signal} = lifetime;

    /**
     * Cancel the confirmation if its owner or dialog is removed.
     * @private
     * @returns {void}
     */
    function cancelDetached() {
      if (!owner.isConnected || !dialog.isConnected) finish(false);
    }
    const observer = new document.defaultView.MutationObserver(cancelDetached);

    /**
     * Settle the confirmation once and release its listeners and focus.
     * @private
     * @param {boolean} approved - Whether the user confirmed the action.
     * @returns {void}
     */
    const finish = approved => {
      if (approved && verificationInput && !validInput()) return;
      if (completed) return;
      completed = true;
      observer.disconnect();
      lifetime.abort();
      if (confirmation?.dialog === dialog) confirmation = null;
      if (dialog.open) dialog.close();
      dialog.remove();
      if (previousFocus?.isConnected) previousFocus.focus({preventScroll: true});
      resolve(reasonLabel ? (approved ? verificationInput.value.trim() : null) : approved);
    };
    confirmation = {owner, dialog, finish};

    /**
     * Resolve the confirmation as cancelled.
     * @private
     * @returns {void}
     */
    function cancelDecision() {
      return finish(false);
    }
    cancel?.addEventListener('click', cancelDecision, {signal});
    /**
     * Accept when the verification requirement is satisfied.
     * @private
     * @returns {void}
     */
    function acceptDecision() {
      if (!accept.disabled) finish(true);
    }
    accept.addEventListener('click', acceptDecision, {signal});
    /**
     * Check the required reason or exact verification phrase.
     * @returns {boolean} Whether the current input allows acceptance.
     */
    function validInput() {
      return reasonLabel ? Boolean(verificationInput.value.trim()) : verificationInput.value === verification.value;
    }
    if (verificationInput) {
      /**
       * Enable confirmation when the required text matches.
       * @private
       * @returns {void}
       */
      const validateVerification = () => {
        accept.disabled = !validInput();
      };
      verificationInput.addEventListener('input', validateVerification, {signal});

      /**
       * Accept a verified value when Enter is pressed.
       * @private
       * @param {KeyboardEvent} event - Event delivered by the browser.
       * @returns {void}
       */
      const submitVerification = (event) => {
        if (event.key === 'Enter' && !event.isComposing) {
          event.preventDefault();
          if (!accept.disabled) finish(true);
        }
      };
      verificationInput.addEventListener('keydown', submitVerification, {signal});
    }

    /**
     * Handle a native dialog cancellation without a second close.
     * @private
     * @param {Event} event - Event delivered by the browser.
     * @returns {void}
     */
    function cancelNative(event) {
      event.preventDefault();
      finish(false);
    }
    dialog.addEventListener('cancel', cancelNative, {signal});

    /**
     * Resolve an externally closed dialog as cancelled.
     * @private
     * @returns {void}
     */
    function finishClosed() {
      return finish(false);
    }
    dialog.addEventListener('close', finishClosed, {signal});

    /**
     * Cancel a click on the backdrop.
     * @private
     * @param {MouseEvent} event - Event delivered by the browser.
     * @returns {void}
     */
    function cancelBackdrop(event) {
      if (event.target === dialog) finish(false);
    }
    dialog.addEventListener('click', cancelBackdrop, {signal});

    /**
     * Prevent the underlying page from scrolling.
     * @private
     * @param {WheelEvent} event - Event delivered by the browser.
     * @returns {void}
     */
    function constrainWheel(event) {
      if (!content.contains(event.target)) event.preventDefault();
    }
    dialog.addEventListener('wheel', constrainWheel, {signal, passive: false});

    /**
     * Keep keyboard focus inside the confirmation and handle Escape.
     * @private
     * @param {KeyboardEvent} event - Event delivered by the browser.
     * @returns {void}
     */
    function handleDialogKey(event) {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        finish(false);
        return;
      }
      if (event.key !== 'Tab') return;
      event.preventDefault();
      event.stopPropagation();

      /**
       * Select enabled focus destinations.
       * @private
       * @param {HTMLElement} node - Element to update or insert.
       * @returns {boolean}
       */
      const canReceiveFocus = node => node && !node.disabled;
      const fields = [content, verificationInput, acknowledge ? null : cancel, accept].filter(canReceiveFocus), current = fields.indexOf(document.activeElement);
      fields[(current + (event.shiftKey ? -1 : 1) + fields.length) % fields.length].focus();
    }
    dialog.addEventListener('keydown', handleDialogKey, {signal});
    document.body.append(dialog);
    observer.observe(document.body, {childList: true, subtree: true});
    try {
      dialog.showModal();
      firstControl.focus({preventScroll: true});
    }
    catch (error) {
      finish(false);
      throw error;
    }
    return promise;
  }
  const fileIds = new WeakMap();
  let nextFileId = 0;

  /**
   * Encode a form entry while preserving selected file identity.
   * @private
   * @param {(string|File)} value - Successful form entry returned by FormData.
   * @returns {(string|Object|null)}
   */
  function snapshotValue(value) {
    if (typeof value === 'string') return value;
    // FormData creates a new, unnamed File for each read of an empty picker.
    if (!value.name && !value.size) return null;
    if (!fileIds.has(value)) fileIds.set(value, ++nextFileId);
    return {file: fileIds.get(value), name: value.name, size: value.size, type: value.type, lastModified: value.lastModified};
  }

  /**
   * Serialize successful form controls in stable field order.
   * @alias btsUI.dialog.snapshot
   * @param {HTMLFormElement} form - Form whose successful controls are tracked.
   * @param {Array<string>} [ignore=[]] - Field names excluded from change tracking.
   * @returns {string} Stable JSON representation of the successful form entries.
   */
  function snapshot(form, ignore = []) {
    const entries = [];
    const Form = form.ownerDocument?.defaultView?.FormData || globalThis.FormData;
    for (const [name, value] of new Form(form)) {
      if (!ignore.includes(name)) entries.push([name, snapshotValue(value)]);
    }

    /**
     * Compare field names for stable serialization.
     * @private
     * @param {Array} leftEntry - Ordered form entry.
     * @param {Array} rightEntry - Ordered form entry.
     * @returns {number}
     */
    function compareFieldNames([a], [b]) {
      return a.localeCompare(b);
    }
    return JSON.stringify(entries.sort(compareFieldNames));
  }

  /**
   * Group all entries of each name, preserving their submission order.
   * @private
   * @param {string} serialized - JSON snapshot of ordered form entries.
   * @returns {Map<string,Array>}
   */
  function groupValues(serialized) {
    const groups = new Map();
    for (const [name, value] of JSON.parse(serialized)) {
      if (!groups.has(name)) groups.set(name, []);
      groups.get(name).push(value);
    }
    return groups;
  }

  /**
   * Set or remove an attribute only when its value changes.
   * @private
   * @param {HTMLElement} node - Element to update or insert.
   * @param {string} name - Name identifying the requested item.
   * @param {(number|string|null)} value - Value to render or assign.
   * @returns {void}
   */
  function attribute(node, name, value) {
    if (value == null) {
      if (node.hasAttribute(name)) node.removeAttribute(name);
    }
    else if (node.getAttribute(name) !== String(value)) node.setAttribute(name, String(value));
  }

  /**
   * Update visibility, availability, label and tooltip of a dialog action.
   * @alias btsUI.dialog.control
   * @param {HTMLElement} node - Element to update or insert.
   * @param {Object} [options={}] - Configuration for this operation.
   * @param {boolean} [options.hidden] - Hide the element.
   * @param {boolean} [options.disabled] - Disable user interaction.
   * @param {string} [options.label] - Human-readable control label.
   * @param {string} [options.reason] - Explanatory text shown to the user.
   * @returns {void}
   */
  function control(node, { hidden = false, disabled = false, label, reason = '' } = {}) {
    if (node.hidden !== hidden) node.hidden = hidden;
    if ('disabled' in node) {
      if (node.disabled !== disabled) node.disabled = disabled;
    }
    else if (node.matches('a[href]')) {
      attribute(node, 'aria-disabled', disabled ? 'true' : null);
      if (node.tabIndex !== (disabled ? -1 : 0)) node.tabIndex = disabled ? -1 : 0;
    }
    if (label != null && node.textContent !== label) {
      if (node.dataset?.btsUi === 'button') {
        button.setLabel(node, label);
      } else {
        node.textContent = label;
      }
    }
    attribute(node, 'title', reason || null);
  }

  /**
   * Track editable form state and guard submit and close operations.
   * @alias btsUI.dialog.create
   * @param {HTMLFormElement} form - Form whose successful controls are tracked.
   * @param {Object} options - Configuration for this operation.
   * @param {Function} options.onUpdate - Receives the current dirty flag and busy operation.
   * @param {Function} options.confirmDiscard - Returns a boolean or promise authorizing loss of unsaved changes.
   * @param {Array<string>} [options.ignore] - Field names excluded from change tracking.
   * @param {Function} [options.read] - Reads a comparable serialized form snapshot.
   * @param {boolean} [options.allowUnchanged] - Allow submitting a form with no edits.
   * @returns {btsUI.dialog.FormController} Edit tracking and operation guards returned by dialog.create.
   */
  function create(form, {
    onUpdate,
    confirmDiscard,
    ignore = [],
    read,
    allowUnchanged = false,
  }) {
    /**
     * Read the application snapshot or serialize the tracked controls.
     * @private
     * @returns {string} Snapshot used to compare form edits.
     */
    function readSnapshot() {
      return read ? read() : snapshot(form, ignore);
    }

    let baseline = readSnapshot(), currentSnapshot = baseline, dirty = false, busy = null, destroyed = false;

    /**
     * Read the current dirty flag and running operation.
     * @alias btsUI.dialog.FormController#state
     * @returns {{dirty: boolean, busy: (string|null)}} Unsaved-change flag and active operation, or null when idle.
     */
    const state = () => ({ dirty, busy });

    /**
     * Notify the form owner of the current lifecycle state.
     * @private
     * @returns {{dirty: boolean, busy: (string|null)}} Current form state.
     */
    const notify = () => {
      onUpdate(state());
      return state();
    };

    /**
     * Recompute changes against the accepted baseline.
     * @alias btsUI.dialog.FormController#refresh
     * @returns {{dirty: boolean, busy: (string|null)}} Current form state.
     */
    const refresh = () => {
      currentSnapshot = readSnapshot();
      dirty = currentSnapshot !== baseline;
      return notify();
    };

    /**
     * Refresh the form state after a native edit.
     * @private
     * @returns {{dirty: boolean, busy: (string|null)}} Current form state.
     */
    const input = () => refresh();
    // Capture prevents duplicate submits before the existing form handler runs.

    /**
     * Suppress submission while busy or when no changes can be saved.
     * @private
     * @param {Event} event - Event delivered by the browser.
     * @returns {void}
     */
    const submit = event => {
      refresh();
      if (busy || !dirty && !allowUnchanged) {
        event.preventDefault();
        event.stopImmediatePropagation();
      }
    };
    form.addEventListener('input', input);
    form.addEventListener('change', input);
    form.addEventListener('submit', submit, true);
    const controller = {
      state,
      refresh,

      /**
       * List fields whose ordered values differ from the baseline.
       * @alias btsUI.dialog.FormController#changedFields
       * @returns {Array<string>} Distinct field names whose values differ from the accepted snapshot.
       */
      changedFields() {
        const before = groupValues(baseline), after = groupValues(currentSnapshot);

        /**
         * Compare all values submitted under one field name.
         * @private
         * @param {string} name - Name identifying the requested item.
         * @returns {boolean}
         */
        function hasChanged(name) {
          return JSON.stringify(before.get(name)) !== JSON.stringify(after.get(name));
        }
        return [...new Set([...before.keys(), ...after.keys()])].filter(hasChanged);
      },

      /**
       * Start a permitted operation and prevent overlapping work.
       * @alias btsUI.dialog.FormController#begin
       * @param {string} operation - Identifier of the requested operation.
       * @returns {boolean} True if the operation was started.
       */
      begin(operation) {
        refresh();
        if (busy || operation === 'save' && !dirty && !allowUnchanged) return false;
        busy = operation;
        notify();
        return true;
      },

      /**
       * Clear the running operation and refresh the form state.
       * @alias btsUI.dialog.FormController#end
       * @returns {void}
       */
      end() {
        busy = null;
        refresh();
      },

      /**
       * Accept the current form values as the new saved baseline.
       * @alias btsUI.dialog.FormController#accept
       * @returns {void}
       */
      accept() {
        baseline = currentSnapshot = readSnapshot();
        dirty = false;
        busy = null;
        notify();
      },

      /**
       * Exclude fields from subsequent change detection.
       * @alias btsUI.dialog.FormController#ignoreFields
       * @param {Array<string>} names - Field names excluded from change tracking.
       * @returns {{dirty: boolean, busy: (string|null)}} Updated form state.
       */
      ignoreFields(names) {
        const excluded = new Set(names);
        for (const name of names) if (!ignore.includes(name)) ignore.push(name);

        /**
         * Keep entries belonging to tracked fields.
         * @private
         * @param {Array} leftEntry - Ordered form entry.
         * @returns {boolean}
         */
        function isTracked([name]) {
          return !excluded.has(name);
        }
        baseline = JSON.stringify(JSON.parse(baseline).filter(isTracked));
        return refresh();
      },

      /**
       * Check whether the form can close, asking about unsaved edits as needed.
       * @alias btsUI.dialog.FormController#canClose
       * @returns {(boolean|Promise<boolean>)} The immediate decision or a promise for the discard decision.
       */
      canClose() {
        if (destroyed) return false;
        refresh();
        if (busy) return false;
        if (!dirty) return true;
        const answer = confirmDiscard();

        /**
         * Honor an asynchronous decision only for a live, idle form.
         * @private
         * @param {boolean} approved - Whether the user confirmed the action.
         * @returns {boolean}
         */
        function stillApproved(approved) {
          return !!approved && !destroyed && !busy;
        }
        return answer && typeof answer.then === 'function' ? answer.then(stillApproved) : !!answer;
      },

      /**
       * Release form listeners and any confirmation owned by this form.
       * @alias btsUI.dialog.FormController#destroy
       * @returns {void}
       */
      destroy() {
        destroyed = true;
        dismissConfirmation(form);
        form.removeEventListener('input', input);
        form.removeEventListener('change', input);
        form.removeEventListener('submit', submit, true);
        instances.delete(form);
      },
    };
    instances.set(form, controller);
    notify();
    return controller;
  }

  /**
   * Show a single-action warning dialog.
   * @alias btsUI.dialog.alert
   * @param {Object} options - Configuration for this component.
   * @param {HTMLElement} options.owner - Container that owns the component.
   * @param {string} options.title - Heading or tooltip text.
   * @param {string} options.message - Explanatory text shown to the user.
   * @param {HTMLElement} [options.returnFocus] - Element to focus after dismissal.
   * @returns {Promise<boolean>} Resolves to true on acknowledgement and false on dismissal.
   */
  const alert = options => confirm({...options, acknowledge: true, danger: true, confirmLabel: 'Schließen'});
  return {
    actions,
    frame,
    overlay,
    panel,
    centerPanel,
    documentPanel,
    create,
    /**
     * Look up the controller currently associated with a form.
     * @alias btsUI.dialog.get
     * @param {HTMLFormElement} form - Form whose successful controls are tracked.
     * @returns {(btsUI.dialog.FormController|undefined)} The controller created for this form.
     */
    get: form => instances.get(form),
    control,
    snapshot,
    confirm,
    reason,
    alert,
    dismissConfirmation,
  };
})();

/*@DEV*/
if (typeof module !== 'undefined') module.exports = btsUIDialog;
/*/@DEV*/
