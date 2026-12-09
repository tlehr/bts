/* global btsUIIcons, btsUIButton */
/* exported btsUIDropdown */
'use strict';

/**
 * Build the dropdown class and shared popup helpers.
 * @private
 * @returns {Function}
 */
var btsUIDropdown = (() => {
  const instances = new Set();
  let sequence = 0;

  /**
   * Write an attribute only when its serialized value changes.
   * @private
   * @param {HTMLElement} node - Element to update or insert.
   * @param {string} name - Name identifying the requested item.
   * @param {(number|string|null)} value - Value to render or assign.
   * @returns {void}
   */
  const setAttribute = (node, name, value) => {
    if (node.getAttribute(name) !== String(value)) node.setAttribute(name, String(value));
  };

  /**
   * Normalize user input for case- and accent-insensitive matching.
   * @private
   * @param {(number|string|null)} value - Value to render or assign.
   * @returns {string}
   */
  const normalize = value => String(value || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLocaleLowerCase().trim();

  return class Dropdown {
    /**
     * Position a list above or below its anchor within the visible window.
     * @alias btsUI.Dropdown.positionList
     * @param {HTMLElement} control - Anchor of the floating option list.
     * @param {HTMLElement} popup - Container for the option rows.
     * @param {Object} [options={}] - Configuration for this operation.
     * @param {HTMLElement} [options.viewport] - Optional scrollable panel bounding the trigger.
     * @param {number} [options.flipThreshold] - Minimum space below the trigger before considering upward placement, in pixels.
     * @returns {boolean} False if the anchor is hidden or outside the visible viewport.
     */
    static positionList(control, popup, {viewport, flipThreshold = 160} = {}) {
      const box = control.getBoundingClientRect(), panel = viewport?.getBoundingClientRect();
      const {innerWidth, innerHeight} = control.ownerDocument.defaultView;
      if (!control.getClientRects().length || control.closest('[hidden],[inert]') ||
          box.bottom < Math.max(0, panel?.top || 0) || box.top > Math.min(innerHeight, panel?.bottom ?? innerHeight)) return false;
      const above = box.top - 8, below = innerHeight - box.bottom - 8;
      const upwards = below < flipThreshold && above > below;
      const width = Math.max(0, Math.min(box.width, innerWidth - 16));
      Object.assign(popup.style, {
        width: width + 'px',
        left: Math.max(8, Math.min(box.left, innerWidth - width - 8)) + 'px',
        maxHeight: Math.max(0, Math.min(300, upwards ? above : below)) + 'px',
        top: upwards ? 'auto' : box.bottom + 4 + 'px',
        bottom: upwards ? innerHeight - box.top + 4 + 'px' : 'auto',
      });
      return true;
    }

    /**
     * Enhance a native select or text input and retain its form value.
     * @class
     * @alias btsUI.Dropdown
     * @param {(HTMLSelectElement|HTMLInputElement)} select - Native control to enhance.
     * @param {Object} [options={}] - Callbacks and display settings for this picker.
     * @param {string} [options.label] - Human-readable control label.
     * @param {boolean} [options.searchable] - Enable editable filtering for a select.
     * @param {HTMLElement} [options.viewport] - Optional scrollable panel bounding the trigger.
     * @param {Function} [options.beforeOpen] - Refresh source options before opening.
     * @param {string} [options.searchPlaceholder] - Placeholder shown during filtering.
     * @param {number} [options.minQueryLength] - Minimum query length before requesting matches.
     * @param {Function} [options.getMatches] - Returns suggestions for the normalized search text.
     * @param {Function} [options.onSelect] - Receives the chosen suggestion.
     * @param {Function} [options.onInput] - Receives the edited input value.
     * @param {string} [options.emptyText] - Message displayed when the search yields no results.
     * @param {boolean} [options.libraryButton] - Use the shared button presentation for a simple select.
     * @param {boolean} [options.showSymbol] - Show symbols beside simple options.
     * @param {string} [options.role] - Icon name for a searchable field.
     * @param {Function} [options.optionIcon] - Return the icon name for a native option.
     * @param {Function} [options.selectedText] - Return the closed field text for a native option.
     * @param {Function} [options.getLeadingOptions] - Return suggestions before the search results.
     * @param {Function} [options.getTrailingOptions] - Return suggestions after the search results.
     * @param {Function} [options.onDestroy] - Called after the original control has been restored.
     * @returns {Dropdown} The picker controlling this native form element.
     */
    constructor(select, options = {}) {
      const document = select.ownerDocument, window = document.defaultView;
      const controller = new window.AbortController(), {signal} = controller;
      const id = 'bts-dropdown-' + ++sequence, label = select.labels?.[0];
      const oldFor = label?.getAttribute('for'), wasHidden = select.hidden;
      const labelText = options.label || select.getAttribute('aria-label') || label?.textContent.trim() || select.name;
      const wrapper = document.createElement('span');
      const freeText = select.matches('input');
      wrapper.className = freeText ? 'bts-ui-suggestion-field' : options.searchable ? 'ls-official-picker' : 'ls-choice-picker';
      wrapper.dataset.btsUi = 'dropdown';
      wrapper.dataset.field = select.name;
      select.before(wrapper);
      wrapper.append(select);
      if (!freeText) select.hidden = true;
      if (label) label.htmlFor = freeText ? select.id || id : id;
      let popup, control, disposed = false;

      /**
       * Attach the popup to the control's dialog or document.
       * @private
       * @param {HTMLElement} list - Container for the option rows.
       * @param {HTMLElement} trigger - Control that initiates the action.
       * @returns {void}
       */
      const attach = (list, trigger) => {
        popup = list;
        control = trigger;
        list.dataset.btsUi = 'dropdown-list';
        (select.closest('dialog') || document.body).append(list);
      };

      /**
       * Close competing lists and refresh source options before opening.
       * @private
       * @returns {void}
       */
      const prepare = () => {
        for (const picker of instances) if (picker !== this) picker.close();
        const host = select.closest('dialog') || document.body;
        if (popup.parentNode !== host) host.append(popup);
        options.beforeOpen?.();
      };

      /**
       * Reposition an open list or close it if the anchor is out of view.
       * @private
       * @returns {void}
       */
      const position = () => {
        if (popup.hidden) return;
        if (!Dropdown.positionList(control, popup, {viewport: options.viewport})) this.close();
      };
      const icons = typeof module !== 'undefined' && module.exports ? require('./icons') : btsUIIcons;

      /**
       * Render a registered icon for the owning document.
       * @private
       * @param {string} name - Name identifying the requested item.
       * @returns {string}
       */
      const icon = name => icons.create(name, document).outerHTML;
      const shared = {select, document, wrapper, id, labelText, attach, signal, position, prepare, icon, icons};
      const mode = freeText ? suggestions(shared, options) : options.searchable ? searchable(shared, options) : selectOnly(shared, options);
      this.popup = popup;
      this.prefix = mode.prefix;
      /**
       * Synchronize the visible control with its current native value and options.
       * @function btsUI.Dropdown#refresh
       * @returns {void}
       */
      this.refresh = mode.refresh;

      /**
       * Dismiss the list and restore the closed presentation.
       * @function btsUI.Dropdown#close
       * @returns {void}
       */
      this.close = mode.close;

      /**
       * Refresh source options while the list is open.
       * @alias btsUI.Dropdown#refreshSource
       * @returns {void}
       */
      this.refreshSource = () => {
        if (!popup.hidden) {
          options.beforeOpen?.();
          mode.refresh();
        }
      };

      /**
       * Update live details in the open list.
       * @alias btsUI.Dropdown#refreshDetails
       * @returns {void}
       */
      this.refreshDetails = () => {
        if (!popup.hidden) mode.refreshDetails?.();
      };

      /**
       * Restore the source control and release popup listeners and nodes.
       * @alias btsUI.Dropdown#destroy
       * @returns {void}
       */
      this.destroy = () => {
        if (disposed) return;
        disposed = true;
        mode.close();
        mode.dispose?.();
        controller.abort();
        instances.delete(this);
        popup.remove();
        wrapper.replaceWith(select);
        select.hidden = wasHidden;
        if (label && oldFor != null) {
          label.htmlFor = oldFor;
        } else {
          label?.removeAttribute('for');
        }
        options.onDestroy?.(this);
      };

      /**
       * Close when a pointer press lands outside the picker.
       * @private
       * @param {PointerEvent} event - Event delivered by the browser.
       * @returns {void}
       */
      const closeOutside = event => {
        if (!wrapper.contains(event.target) && !popup.contains(event.target)) this.close();
      };
      document.addEventListener('pointerdown', closeOutside, {signal});

      /**
       * Reposition after scrolling outside the option list.
       * @private
       * @param {Event} event - Event delivered by the browser.
       * @returns {void}
       */
      function repositionOnScroll(event) {
        if (!popup.contains(event.target)) position();
      }
      document.addEventListener('scroll', repositionOnScroll, {capture: true, signal});
      window.addEventListener('resize', position, {signal});

      /**
       * Synchronize the restored value unless the picker was destroyed.
       * @private
       * @returns {void}
       */
      const refreshRestoredValue = () => {
        if (!disposed) this.refresh();
      };

      /**
       * Schedule a refresh after native form reset.
       * @private
       * @returns {void}
       */
      function afterReset() {
        queueMicrotask(refreshRestoredValue);
      }
      select.form?.addEventListener('reset', afterReset, {signal});
      instances.add(this);
      this.refresh();
    }
  };

  // Delegate pointer events so removed options need no individual listeners.

  /**
   * Delegate pointer navigation and manage the active descendant.
   * @private
   * @param {HTMLElement} control - Anchor of the floating option list.
   * @param {HTMLElement} popup - Container for the option rows.
   * @param {Function} choose - Callback that commits an option row.
   * @param {AbortSignal} signal - Lifetime of the component's listeners.
   * @param {boolean} [chooseOnPress=false] - Whether to commit on primary pointer press.
   * @returns {Object}
   */
  function listNavigation(control, popup, choose, signal, chooseOnPress = false) {
    const rows = new WeakMap();
    let active;

    /**
     * Mark the active row and optionally scroll it into view.
     * @private
     * @param {Object} row - Option or segment model being considered.
     * @param {boolean} [scroll=false] - Whether to scroll the active option into view.
     * @returns {void}
     */
    function activate(row, scroll = false) {
      if (active !== row) {
        active?.node.classList.remove('is-active');
        if (chooseOnPress && active) setAttribute(active.node, 'aria-selected', false);
        active = row;
        active?.node.classList.add('is-active');
        if (chooseOnPress && active) setAttribute(active.node, 'aria-selected', true);
      }
      if (active) {
        setAttribute(control, 'aria-activedescendant', active.node.id);
        if (scroll) active.node.scrollIntoView({block: 'nearest'});
      } else control.removeAttribute('aria-activedescendant');
    }

    /**
     * Resolve an option row from the event target.
     * @private
     * @param {Event} event - Event delivered by the browser.
     * @returns {(Object|undefined)}
     */
    const rowAt = event => rows.get(event.target.closest('[role=option]'));

    /**
     * Keep focus on the combobox and optionally select on press.
     * @private
     * @param {MouseEvent} event - Event delivered by the browser.
     * @returns {void}
     */
    function pressOption(event) {
      event.preventDefault();
      if (chooseOnPress && event.button === 0) choose(rowAt(event));
    }
    popup.addEventListener('mousedown', pressOption, {signal});

    /**
     * Select the row targeted by the click.
     * @private
     * @param {MouseEvent} event - Event delivered by the browser.
     * @returns {void}
     */
    function clickOption(event) {
      return choose(rowAt(event));
    }
    popup.addEventListener('click', clickOption, {signal});

    /**
     * Activate an enabled row under the pointer.
     * @private
     * @param {MouseEvent} event - Event delivered by the browser.
     * @returns {void}
     */
    function highlightHoveredOption(event) {
      const row = rowAt(event);
      if (row && !row.disabled) activate(row);
    }
    popup.addEventListener('mousemove', highlightHoveredOption, {signal});
    return {
      activate,
      /**
       * Read the currently active row.
       * @private
       * @returns {(Object|null|undefined)}
       */
      get active() {
        return active;
      },
      /**
       * Associate an option node with its navigation model.
       * @private
       * @param {Object} row - Option or segment model being considered.
       * @returns {void}
       */
      register(row) {
        rows.set(row.node, row);
      },
    };
  }

  // A text input keeps its draft as the native form value. Suggestions can
  // carry identities or actions independent of the text ultimately displayed.

  /**
   * Build a free-text suggestion list around the original input.
   * @private
   * @param {Object} context - DOM bindings shared by the picker modes.
   * @param {Object} options - Configuration for this operation.
   * @returns {Object}
   */
  function suggestions({select: input, document, wrapper, id, labelText, attach, signal, position, prepare}, {
    minQueryLength = 1,
    getMatches,
    getLeadingOptions,
    getTrailingOptions,
    renderSymbols,
    onSelect,
    onInput,
    onBlur,
    optionClass = '',
    labelClass = '',
  }) {
    const attrs = ['id', 'role', 'aria-label', 'aria-haspopup', 'aria-autocomplete', 'aria-controls', 'aria-expanded', 'aria-activedescendant'];

    /**
     * Capture an input attribute before enhancement.
     * @private
     * @param {string} name - Name identifying the requested item.
     * @returns {(string|null)}
     */
    function readAttribute(name) {
      return input.getAttribute(name);
    }
    const original = attrs.map(readAttribute);
    if (!input.id) input.id = id;
    input.setAttribute('role', 'combobox');
    input.setAttribute('aria-haspopup', 'listbox');
    input.setAttribute('aria-autocomplete', 'list');
    input.setAttribute('aria-label', labelText);
    const prefix = document.createElement('span');
    prefix.className = 'bts-ui-suggestion-prefix';
    wrapper.prepend(prefix);
    const popup = document.createElement('div');
    popup.id = id + '-list';
    popup.hidden = true;
    popup.className = 'bts-ui-suggestions';
    popup.setAttribute('role', 'listbox');
    popup.setAttribute('aria-label', labelText);
    input.setAttribute('aria-controls', popup.id);
    input.setAttribute('aria-expanded', 'false');
    attach(popup, input);
    const nav = listNavigation(input, popup, choose, signal, true);
    let rows = [];

    /**
     * Hide suggestions and clear the active descendant.
     * @private
     * @returns {void}
     */
    function close() {
      popup.hidden = true;
      setAttribute(input, 'aria-expanded', false);
      nav.activate(null);
    }

    /**
     * Commit the chosen suggestion and notify the input owner.
     * @private
     * @param {Object} row - Option or segment model being considered.
     * @returns {void}
     */
    function choose(row) {
      if (!row || popup.hidden || input.disabled) return;
      input.value = row.option.text ?? row.option.label;
      close();
      onSelect?.(row.option);
    }

    /**
     * Build the suggestion rows for the current text.
     * @private
     * @returns {void}
     */
    function open() {
      if (!input.isConnected || input.disabled) {
        close();
        return;
      }
      if (popup.hidden) prepare();
      const query = normalize(input.value).replace(/\s+/g, ' ');
      const matches = query.length >= minQueryLength ? getMatches?.(query) || [] : [];
      const leading = getLeadingOptions?.() || [];
      const options = [...leading, ...matches, ...getTrailingOptions?.() || []];
      const fragment = document.createDocumentFragment();
      nav.activate(null);

      /**
       * Construct one accessible suggestion row.
       * @private
       * @param {Object} option - Native option or suggestion record being rendered.
       * @param {number} index - Zero-based position in the collection.
       * @returns {Object}
       */
      function makeSuggestion(option, index) {
        const node = document.createElement('div');
        node.className = 'bts-ui-suggestion ' + optionClass;
        node.id = id + '-option-' + index;
        node.setAttribute('role', 'option');
        node.setAttribute('aria-selected', 'false');
        const symbols = document.createElement('span');
        symbols.className = 'bts-ui-suggestion-symbols';
        renderSymbols?.(symbols, option);
        const label = document.createElement('span');
        label.className = 'bts-ui-suggestion-label ' + labelClass;
        label.textContent = option.label;
        node.append(symbols, label);
        fragment.append(node);
        const row = {node, option};
        nav.register(row);
        return row;
      }
      rows = options.map(makeSuggestion);
      popup.replaceChildren(fragment);
      if (!rows.length) {
        close();
        return;
      }
      popup.hidden = false;
      setAttribute(input, 'aria-expanded', true);
      nav.activate(rows[matches.length ? leading.length : 0]);
      position();
    }

    /**
     * Notify the owner of the draft and refresh suggestions.
     * @private
     * @returns {void}
     */
    function editDraft() {
      onInput?.(input.value);
      open();
    }
    input.addEventListener('input', editDraft, {signal});

    /**
     * Open suggestions and select the draft on focus.
     * @private
     * @returns {void}
     */
    function focusSuggestions() {
      open();
      input.select();
    }
    input.addEventListener('focus', focusSuggestions, {signal});

    /**
     * Reopen the list on a click inside the input.
     * @private
     * @returns {void}
     */
    function reopenSuggestions() {
      if (popup.hidden) open();
    }
    input.addEventListener('click', reopenSuggestions, {signal});

    /**
     * Dismiss suggestions and notify the owner when focus leaves.
     * @private
     * @returns {void}
     */
    function blurSuggestions() {
      close();
      onBlur?.();
    }
    input.addEventListener('blur', blurSuggestions, {signal});

    /**
     * Navigate or commit a suggestion using the keyboard.
     * @private
     * @param {KeyboardEvent} event - Event delivered by the browser.
     * @returns {void}
     */
    function handleSuggestionKey(event) {
      const key = event.key, closed = popup.hidden;
      if (event.isComposing || closed && !['ArrowUp', 'ArrowDown'].includes(key)) return;
      if (!['ArrowUp', 'ArrowDown', 'Home', 'End', 'Escape', 'Enter'].includes(key)) return;
      event.preventDefault();
      event.stopPropagation();
      if (key === 'Escape') {
        close();
        return;
      }
      if (key === 'Enter') {
        choose(nav.active);
        return;
      }
      if (closed) open();
      if (popup.hidden) return;
      const last = rows.length - 1;
      let index = rows.indexOf(nav.active);
      if (key === 'Home' || closed && key === 'ArrowDown') {
        index = 0;
      } else if (key === 'End' || closed) {
        index = last;
      } else {
        index = (index + (key === 'ArrowDown' ? 1 : -1) + rows.length) % rows.length;
      }
      nav.activate(rows[index], true);
    }
    input.addEventListener('keydown', handleSuggestionKey, {signal});
    return {
      prefix,
      close,
      /**
       * Refresh visible suggestions against the current draft.
       * @private
       * @returns {void}
       */
      refresh() {
        if (!popup.hidden) open();
      },
      /**
       * Restore the input attributes captured before enhancement.
       * @private
       * @returns {void}
       */
      dispose() {
        /**
         * Restore one original input attribute.
         * @private
         * @param {string} name - Name identifying the requested item.
         * @param {number} index - Zero-based position in the collection.
         * @returns {void}
         */
        function restoreAttribute(name, index) {
          if (original[index] == null) {
            input.removeAttribute(name);
          } else {
            input.setAttribute(name, original[index]);
          }
        }
        attrs.forEach(restoreAttribute);
      },
    };
  }

  /**
   * Bind native select validation to its visible combobox and error message.
   * @private
   * @param {HTMLSelectElement} select - Source select supplying the submitted value.
   * @param {HTMLElement} trigger - Control that initiates the action.
   * @param {HTMLElement} wrapper - Element surrounding the control.
   * @param {string} id - Element identifier for accessible references.
   * @param {Function} icon - Renders a registered icon as SVG markup.
   * @param {AbortSignal} signal - Lifetime of the component's listeners.
   * @returns {Function}
   */
  function bindValidity(select, trigger, wrapper, id, icon, signal) {
    const document = select.ownerDocument;
    const error = document.createElement('span');
    error.className = 'ls-choice-error';
    error.id = id + '-error';
    error.hidden = true;
    const errorIcon = document.createElement('span');
    errorIcon.innerHTML = icon('alert');
    error.append(errorIcon);
    const errorText = document.createElement('span');
    error.append(errorText);
    error.setAttribute('role', 'alert');
    wrapper.append(error);

    /**
     * Synchronize required, invalid and description attributes.
     * @private
     * @returns {void}
     */
    function refreshValidity() {
      const message = select.validationMessage;
      setAttribute(trigger, 'aria-invalid', !!message);
      if (select.required || select.hasAttribute('aria-required')) {
        setAttribute(trigger, 'aria-required', select.required || select.getAttribute('aria-required'));
      } else {
        trigger.removeAttribute('aria-required');
      }
      if (error.hidden !== !message) error.hidden = !message;
      if (errorText.textContent !== message) errorText.textContent = message;
      const description = [select.getAttribute('aria-describedby'), message ? error.id : null].filter(Boolean).join(' ');
      if (description) {
        setAttribute(trigger, 'aria-describedby', description);
      } else {
        trigger.removeAttribute('aria-describedby');
      }
    }

    /**
     * Focus the visible control when native form validation fails.
     * @private
     * @param {Event} event - Event delivered by the browser.
     * @returns {void}
     */
    function reportInvalidSelect(event) {
      event.preventDefault();
      refreshValidity();
      trigger.focus({preventScroll: true});
    }
    select.addEventListener('invalid', reportInvalidSelect, {signal});
    return refreshValidity;
  }

  /**
   * Build the non-editable combobox for a native select.
   * @private
   * @param {Object} context - DOM bindings shared by the picker modes.
   * @param {Object} options - Configuration for this operation.
   * @returns {Object}
   */
  function selectOnly({select, document, wrapper, id, labelText, attach, signal, position, prepare, icon, icons}, {renderSymbol, libraryButton = false, showSymbol = true, selectedText = optionText}) {
    const attr = setAttribute;
    const symbol = document.createElement('span');
    const buttons = typeof module !== 'undefined' && module.exports ? require('./button') : btsUIButton;
    const trigger = libraryButton ? buttons.create({document, label: labelText, icon: showSymbol ? symbol : undefined, variant: 'choice'}) : document.createElement('button');
    trigger.type = 'button';
    trigger.id = id;
    trigger.classList.add('ls-choice-trigger');
    trigger.setAttribute('role', 'combobox');
    trigger.setAttribute('aria-haspopup', 'listbox');
    trigger.setAttribute('aria-autocomplete', 'none');
    trigger.setAttribute('aria-controls', id + '-list');
    trigger.setAttribute('aria-expanded', 'false');
    wrapper.append(trigger);
    const text = libraryButton ? trigger.querySelector('.bts-ui-button-label') : document.createElement('span');
    const context = document.createElement('small');
    if (libraryButton) {
      trigger.lastElementChild.before(context);
    } else {
      symbol.className = 'ls-choice-symbol';
      if (showSymbol) trigger.append(symbol);
      const value = document.createElement('span');
      value.className = 'ls-choice-value';
      trigger.append(value);
      text.className = 'ls-choice-label';
      value.append(text);
      context.className = 'ls-choice-context';
      value.append(context);
      const arrow = document.createElement('span');
      arrow.className = 'ls-choice-arrow';
      arrow.innerHTML = icon('down');
      trigger.append(arrow);
    }
    const refreshValidity = bindValidity(select, trigger, wrapper, id, icon, signal);
    const popup = document.createElement('div');
    popup.id = id + '-list';
    popup.className = 'ls-choice-options';
    popup.hidden = true;
    popup.toggleAttribute('data-compact-control', libraryButton);
    popup.dataset.field = select.name;
    popup.setAttribute('role', 'listbox');
    popup.setAttribute('aria-label', labelText);
    attach(popup, trigger);
    const nav = listNavigation(trigger, popup, choose, signal), {activate} = nav;
    const rows = new Map(), groups = new Map();
    let items = [], rowSequence = 0;

    /**
     * Update an option symbol only when its visual identity changes.
     * @private
     * @param {HTMLElement} node - Element to update or insert.
     * @param {Object} option - Native option or suggestion record being rendered.
     * @returns {void}
     */
    function drawSymbol(node, option) {
      if (renderSymbol) {
        renderSymbol(node, option);
        return;
      }
      const court = option?.dataset.courtNumber, symbolName = option?.dataset.icon || 'info';
      const key = court != null ? 'court:' + court : symbolName;
      if (node.dataset.symbol === key) return;
      node.dataset.symbol = key;
      node.textContent = '';
      if (court != null) {
        icons.court(node, court);
      } else {
        node.innerHTML = icon(symbolName);
      }
    }

    /**
     * Collapse the list and clear its active descendant.
     * @private
     * @returns {void}
     */
    function close() {
      popup.hidden = true;
      attr(trigger, 'aria-expanded', false);
      activate(null);
    }

    /**
     * Reconcile option and group nodes with the native select.
     * @private
     * @returns {void}
     */
    function refreshRows() {
      const seen = new Set(), positions = new Map();
      items = [];

      /**
       * Insert a child at its next position in the group.
       * @private
       * @param {(HTMLElement|DocumentFragment)} parent - Parent receiving the new element.
       * @param {HTMLElement} child - Element to update or insert.
       * @returns {void}
       */
      function place(parent, child) {
        const index = positions.get(parent) ?? (parent === popup ? 0 : 1);
        if (parent.children[index] !== child) parent.insertBefore(child, parent.children[index] || null);
        positions.set(parent, index + 1);
      }
      for (const option of select.options) {
        const group = option.parentElement.tagName === 'OPTGROUP' ? option.parentElement : null;
        if (option.hidden || group?.hidden || seen.has(option.value)) continue;
        seen.add(option.value);
        let row = rows.get(option.value);
        if (!row) {
          const node = document.createElement('div');
          node.className = 'ls-choice-option';
          node.id = id + '-option-' + ++rowSequence;
          node.setAttribute('role', 'option');
          const rowSymbol = document.createElement('span');
          rowSymbol.className = 'ls-choice-symbol';
          if (showSymbol) node.append(rowSymbol);
          const rowText = document.createElement('span');
          rowText.className = 'ls-choice-label';
          node.append(rowText);
          const check = document.createElement('span');
          check.className = 'ls-choice-check';
          check.innerHTML = icon('check');
          node.append(check);
          row = {node, symbol: rowSymbol, text: rowText};
          rows.set(option.value, row);
          nav.register(row);
        }
        row.option = option;
        row.disabled = option.disabled || option.parentElement.disabled;
        attr(row.node, 'data-value', option.value);
        attr(row.node, 'data-level', option.dataset.level || '0');
        attr(row.node, 'data-kind', option.dataset.kind || '');
        attr(row.node, 'aria-selected', option.selected);
        attr(row.node, 'aria-disabled', row.disabled);
        if (row.text.textContent !== option.textContent) row.text.textContent = option.textContent;
        if (showSymbol) drawSymbol(row.symbol, option);
        let parent = popup;
        if (group) {
          parent = groups.get(group);
          if (!parent) {
            parent = document.createElement('div');
            parent.setAttribute('role', 'group');
            const heading = document.createElement('div');
            heading.className = 'ls-official-group';
            heading.id = id + '-group-' + ++rowSequence;
            parent.setAttribute('aria-labelledby', heading.id);
            parent.append(heading);
            groups.set(group, parent);
          }
          if (!positions.has(parent)) {
            if (parent.firstChild.textContent !== group.label) parent.firstChild.textContent = group.label;
            place(popup, parent);
          }
        }
        place(parent, row.node);
        items.push(row);
      }
      for (const [key, row] of rows) if (!seen.has(key)) {
        row.node.remove();
        rows.delete(key);
      }
      for (const [group, node] of groups) if (!positions.has(node)) {
        node.remove();
        groups.delete(group);
      }
    }

    /**
     * Locate the first enabled option.
     * @private
     * @param {Object} row - Option or segment model being considered.
     * @returns {boolean}
     */
    function isEnabled(row) {
      return !row.disabled;
    }

    /**
     * Locate the selected selectable row.
     * @private
     * @param {Object} row - Option or segment model being considered.
     * @returns {boolean}
     */
    function isSelectedEnabled(row) {
      return row.option.selected && !row.disabled;
    }

    /**
     * Synchronize the visible label, validity and available options.
     * @private
     * @returns {void}
     */
    function refresh() {
      if (showSymbol || !popup.hidden) refreshRows();
      const selected = select.selectedOptions[0];
      const caption = selected ? selectedText(selected) : '';
      if (text.textContent !== caption) text.textContent = caption;
      if (context.textContent !== (selected?.dataset.context || '')) context.textContent = selected?.dataset.context || '';
      if (context.hidden !== !context.textContent) context.hidden = !context.textContent;
      if (showSymbol) drawSymbol(symbol, selected);
      attr(trigger, 'title', selected?.title || '');
      attr(trigger, 'aria-label', [labelText, text.textContent, context.textContent].filter(Boolean).join(' '));
      if (trigger.disabled !== select.disabled) trigger.disabled = select.disabled;
      refreshValidity();
      if (select.disabled) close();
      else if (!popup.hidden) {
        if (!items.includes(nav.active) || nav.active?.disabled) activate(items.find(isSelectedEnabled) || items.find(isEnabled));
        position();
      }
    }

    /**
     * Open the list and activate the current option.
     * @private
     * @returns {void}
     */
    function open() {
      if (select.disabled) return;
      trigger.focus({preventScroll: true});
      prepare();
      popup.hidden = false;
      refresh();
      position();
      if (popup.hidden) return;
      attr(trigger, 'aria-expanded', true);
      activate(items.find(isSelectedEnabled) || items.find(isEnabled), true);
    }

    /**
     * Commit an enabled option and emit a native change when needed.
     * @private
     * @param {Object} row - Option or segment model being considered.
     * @returns {void}
     */
    function choose(row) {
      if (!row || row.disabled || select.disabled) return;
      const changed = select.value !== row.option.value;
      select.value = row.option.value;
      close();
      refresh();
      if (changed) select.dispatchEvent(new document.defaultView.Event('change', {bubbles: true}));
      trigger.focus({preventScroll: true});
    }

    /**
     * Toggle the option list with the trigger.
     * @private
     * @returns {void}
     */
    function toggleList() {
      if (popup.hidden) {
        open();
      } else {
        close();
      }
    }
    trigger.addEventListener('click', toggleList, {signal});
    let typed = '', lastKey = 0;

    /**
     * Handle type-ahead, activation and keyboard navigation.
     * @private
     * @param {KeyboardEvent} event - Event delivered by the browser.
     * @returns {void}
     */
    function handleSelectionKey(event) {
      const key = event.key;
      if (key.length === 1 && key !== ' ' && !event.ctrlKey && !event.altKey && !event.metaKey) {
        event.preventDefault();
        if (popup.hidden) open();
        const now = Date.now();
        typed = normalize((now - lastKey < 750 ? typed : '') + key);
        lastKey = now;

        /**
         * Match an enabled option against the typed prefix.
         * @private
         * @param {Object} row - Option or segment model being considered.
         * @returns {boolean}
         */
        const matchesPrefix = row => !row.disabled && normalize(row.option.textContent).startsWith(typed);
        const match = items.find(matchesPrefix);
        if (match) activate(match, true);
        return;
      }
      if (key === 'Escape' && !popup.hidden) {
        event.preventDefault();
        event.stopPropagation();
        close();
        return;
      }
      if (key === 'Tab') {
        close();
        return;
      }
      if (!['Enter', ' ', 'ArrowDown', 'ArrowUp', 'Home', 'End'].includes(key)) return;
      event.preventDefault();
      event.stopPropagation();
      if (key === 'Enter' || key === ' ') {
        if (popup.hidden) {
          open();
        } else {
          choose(nav.active);
        }
        return;
      }
      if (popup.hidden) {
        open();
        if (key.startsWith('Arrow')) return;
      }
      const enabled = items.filter(isEnabled);
      if (!enabled.length) return;
      const index = enabled.indexOf(nav.active), last = enabled.length - 1;
      const next = key === 'Home' ? 0 : key === 'End' ? last : index < 0 ? key === 'ArrowUp' ? last : 0 : (index + (key === 'ArrowDown' ? 1 : -1) + enabled.length) % enabled.length;
      activate(enabled[next], true);
    }
    trigger.addEventListener('keydown', handleSelectionKey, {signal});
    trigger.addEventListener('blur', close, {signal});
    select.addEventListener('change', refresh, {signal});

    /**
     * Forward focus from the source select to the visible trigger.
     * @private
     * @returns {void}
     */
    function focusTrigger() {
      return trigger.focus({preventScroll: true});
    }
    select.addEventListener('focus', focusTrigger, {signal});
    return {refresh, close};
  }

  /**
   * Use the option text as the default visible selection.
   * @private
   * @param {HTMLOptionElement} option - Option whose label is displayed.
   * @returns {string}
   */
  function optionText(option) {
    return option.textContent;
  }

  /**
   * Build an editable filter for selecting an existing option.
   * @private
   * @param {Object} context - DOM bindings shared by the picker modes.
   * @param {Object} options - Configuration for this operation.
   * @returns {Object}
   */
  function searchable({select, document, wrapper, id, labelText, attach, signal, position, prepare, icon}, {
    role = 'search',
    optionIcon,
    selectedText = optionText,
    details,
    emptyText = 'Keine Treffer',
    toggleLabel = labelText,
    searchPlaceholder = '',
    onCreate,
    createLabel,
  }) {
    const rows = new Map(), headers = new Map();
    const selectedIcon = document.createElement('span');
    selectedIcon.className = 'ls-official-icon';
    selectedIcon.innerHTML = icon(role);
    wrapper.append(selectedIcon);
    const input = document.createElement('input');
    input.id = id;
    input.type = 'text';
    input.autocomplete = 'off';
    input.className = 'ls-official-input';
    input.setAttribute('role', 'combobox');
    input.setAttribute('aria-autocomplete', 'list');
    input.setAttribute('aria-haspopup', 'listbox');
    input.setAttribute('aria-expanded', 'false');
    input.setAttribute('aria-controls', id + '-list');
    input.setAttribute('aria-owns', id + '-list');
    input.setAttribute('aria-label', labelText);
    wrapper.append(input);
    const refreshValidity = bindValidity(select, input, wrapper, id, icon, signal);
    const toggle = document.createElement('button');
    toggle.type = 'button';
    toggle.className = 'ls-official-toggle';
    toggle.innerHTML = icon('down');
    toggle.tabIndex = -1;
    toggle.setAttribute('aria-label', toggleLabel);
    toggle.setAttribute('aria-controls', id + '-list');
    toggle.setAttribute('aria-expanded', 'false');
    wrapper.append(toggle);
    const popup = document.createElement('div');
    popup.id = id + '-list';
    popup.className = 'ls-official-options';
    popup.hidden = true;
    popup.setAttribute('role', 'listbox');
    popup.setAttribute('aria-label', labelText);
    attach(popup, input);
    const nav = listNavigation(input, popup, choose, signal), {activate} = nav;
    const empty = document.createElement('div');
    empty.className = 'ls-official-empty';
    empty.textContent = emptyText;
    empty.setAttribute('role', 'status');
    const createNode = document.createElement('div');
    createNode.className = 'ls-official-option ls-picker-create';
    createNode.id = id + '-create';
    createNode.setAttribute('role', 'option');
    createNode.hidden = true;
    const createRow = {node: createNode};
    if (onCreate) {
      popup.append(createNode);
      nav.register(createRow);
    }
    let items = [], visible = [], query = '', blurTimer, restoringFocus = false, rowSequence = 0;

    /**
     * Restore the selected label and stop live detail updates.
     * @private
     * @returns {void}
     */
    function close() {
      details?.stop();
      popup.hidden = true;
      input.value = select.value ? selectedText(select.selectedOptions[0]) : '';

      /**
       * Find the empty-value placeholder.
       * @private
       * @param {Object} row - Option or segment model being considered.
       * @returns {boolean}
       */
      function isPlaceholder(row) {
        return !row.value;
      }
      input.placeholder = items.find(isPlaceholder)?.text || '';
      setAttribute(input, 'aria-expanded', false);
      setAttribute(toggle, 'aria-expanded', false);
      activate(null);
    }

    /**
     * Filter rows and identify the active visible option.
     * @private
     * @returns {void}
     */
    function render() {
      const needle = normalize(query), groups = new Set();
      visible = [];
      for (const row of items) {
        const matches = !row.value || !needle || normalize(row.text).includes(needle);
        if (row.node.hidden === matches) row.node.hidden = !matches;
        setAttribute(row.node, 'aria-selected', row.value === select.value);
        if (matches && row.value) groups.add(row.group);
        if (matches && !row.disabled) visible.push(row);
      }
      for (const [group, node] of headers) node.hidden = !groups.has(group);

      /**
       * Identify a row with a nonempty selection value.
       * @private
       * @param {Object} row - Option or segment model being considered.
       * @returns {boolean}
       */
      function hasValue(row) {
        return row.value;
      }
      empty.hidden = visible.some(hasValue);
      if (onCreate) {
        /**
         * Check for an exact match to the normalized query.
         * @private
         * @param {Object} row - Option or segment model being considered.
         * @returns {boolean}
         */
        const isExactMatch = (row) => {
          return row.value && normalize(row.text) === needle;
        };
        createNode.hidden = !needle || items.some(isExactMatch);
        if (!createNode.hidden) {
          createNode.textContent = createLabel ? createLabel(query.trim()) : '„' + query.trim() + '“ anlegen';
          visible.push(createRow);
          empty.hidden = true;
        }
      }
      const previous = nav.active && visible.includes(nav.active) ? nav.active : null;

      /**
       * Identify the create-new action.
       * @private
       * @param {Object} row - Option or segment model being considered.
       * @returns {boolean}
       */
      function isCreateRow(row) {
        return row === createRow;
      }

      /**
       * Locate a visible row with a nonempty value.
       * @private
       * @param {Object} row - Option or segment model being considered.
       * @returns {boolean}
       */
      function hasSelectionValue(row) {
        return row.value;
      }

      /**
       * Locate the current selection among visible rows.
       * @private
       * @param {Object} row - Option or segment model being considered.
       * @returns {boolean}
       */
      function isSelected(row) {
        return row.value && row.value === select.value;
      }
      activate(previous || visible.find(isSelected) || visible.find(hasSelectionValue) || visible.find(isCreateRow) || null);
      details?.tick(visible, popup.hidden);
    }

    /**
     * Reconcile source options, group headings and optional details.
     * @private
     * @returns {void}
     */
    function refresh() {
      let group = '';
      const next = [], seen = new Set();
      for (const option of select.options) {
        if (option.hidden || option.parentElement.hidden && option.parentElement !== select) continue;
        if (option.disabled && !option.value) {
          group = option.textContent.replace(/^-+\s*|\s*-+$/g, '');
          continue;
        }
        if (seen.has(option.value)) continue;
        seen.add(option.value);
        let row = rows.get(option.value);
        if (!row) {
          const node = document.createElement('div');
          node.className = 'ls-official-option';
          node.id = id + '-option-' + ++rowSequence;
          node.setAttribute('role', 'option');
          const symbol = document.createElement('span');
          symbol.className = 'ls-official-icon';
          symbol.innerHTML = icon(option.value ? role : 'close');
          node.append(symbol);
          const text = document.createElement('span');
          text.className = 'ls-official-option-label';
          node.append(text);
          row = {node, symbol, label: text, value: option.value};
          details?.init(row);
          rows.set(row.value, row);
          nav.register(row);
        }
        row.text = option.textContent;
        row.group = option.value ? option.parentElement.label || group : '';
        row.disabled = option.disabled || option.parentElement.disabled;
        const symbol = !row.value ? 'close' : optionIcon?.(option) || role;
        if (row.symbolName !== symbol) {
          row.symbol.innerHTML = icon(symbol);
          row.symbolName = symbol;
        }
        if (row.label.textContent !== row.text) row.label.textContent = row.text;
        setAttribute(row.node, 'aria-disabled', row.disabled);
        next.push(row);
      }

      /**
       * Find the placeholder row.
       * @private
       * @param {Object} row - Option or segment model being considered.
       * @returns {boolean}
       */
      function isPlaceholder(row) {
        return !row.value;
      }

      /**
       * Identify a data row rather than the placeholder.
       * @private
       * @param {Object} row - Option or segment model being considered.
       * @returns {boolean}
       */
      function hasValue(row) {
        return row.value;
      }
      items = [...next.filter(hasValue), ...next.filter(isPlaceholder)];
      const wanted = new Set(), nodes = [];
      for (const row of items) {
        if (row.group && !wanted.has(row.group)) {
          wanted.add(row.group);
          let header = headers.get(row.group);
          if (!header) {
            header = document.createElement('div');
            header.className = 'ls-official-group';
            header.textContent = row.group;
            header.setAttribute('role', 'presentation');
            headers.set(row.group, header);
          }
          nodes.push(header);
        }
        if (!row.value) nodes.push(empty);
        nodes.push(row.node);
      }
      if (!nodes.includes(empty)) nodes.push(empty);
      for (const [value, row] of rows) if (!seen.has(value)) {
        row.node.remove();
        rows.delete(value);
      }
      for (const [name, node] of headers) if (!wanted.has(name)) {
        node.remove();
        headers.delete(name);
      }

      /**
       * Move each option or heading to its reconciled DOM position.
       * @private
       * @param {HTMLElement} node - Element to update or insert.
       * @param {number} index - Zero-based position in the collection.
       * @returns {void}
       */
      function placeNode(node, index) {
        if (popup.children[index] !== node) popup.insertBefore(node, popup.children[index] || null);
      }
      nodes.forEach(placeNode);
      if (onCreate) popup.append(createNode);

      /**
       * Find the placeholder text for the closed field.
       * @private
       * @param {Object} row - Option or segment model being considered.
       * @returns {boolean}
       */
      function isEmptyOption(row) {
        return !row.value;
      }
      input.placeholder = popup.hidden ? next.find(isEmptyOption)?.text || '' : searchPlaceholder;
      input.disabled = select.disabled;
      toggle.disabled = select.disabled;
      refreshValidity();
      if (popup.hidden) input.value = select.value ? selectedText(select.selectedOptions[0]) : '';
      details?.refresh(items);
      if (select.disabled) {
        close();
      } else {
        render();
        if (popup.hidden) {
          activate(null);
        } else {
          position();
        }
      }
    }

    /**
     * Open the searchable list with a filter while preserving the draft.
     * @private
     * @param {string} [text=''] - Displayed or edited text.
     * @returns {void}
     */
    function open(text = '') {
      if (select.disabled) return;
      const draft = input.value;
      clearTimeout(blurTimer);
      if (popup.hidden) {
        prepare();
      }
      query = text;
      refresh();
      input.value = draft;
      input.placeholder = searchPlaceholder;
      popup.hidden = false;
      render();
      position();
      if (!popup.hidden) {
        setAttribute(input, 'aria-expanded', true);
        setAttribute(toggle, 'aria-expanded', true);
      }
    }

    /**
     * Commit an enabled selection or invoke the create-new action.
     * @private
     * @param {Object} row - Option or segment model being considered.
     * @returns {void}
     */
    function choose(row) {
      if (!row || row.disabled || select.disabled) return;
      if (row === createRow) {
        const value = query.trim();
        close();
        onCreate(value);
      }
      else {
        select.value = row.value;
        close();
        select.dispatchEvent(new document.defaultView.Event('change', { bubbles: true }));
      }
      restoringFocus = true;
      input.focus({ preventScroll: true });
      restoringFocus = false;
    }

    /**
     * Show all options on a fresh focus.
     * @private
     * @returns {void}
     */
    function focusSearch() {
      if (!restoringFocus && popup.hidden) {
        open();
        input.select();
      }
    }
    input.addEventListener('focus', focusSearch, { signal });

    /**
     * Reopen the filter when the input is clicked.
     * @private
     * @returns {void}
     */
    function reopenSearch() {
      if (popup.hidden) open();
    }
    input.addEventListener('click', reopenSearch, { signal });

    /**
     * Filter options using the edited input.
     * @private
     * @returns {void}
     */
    function filterDraft() {
      query = input.value;
      open(query);
    }
    input.addEventListener('input', filterDraft, { signal });

    /**
     * Defer closing long enough for an option click to complete.
     * @private
     * @returns {void}
     */
    function deferClose() {
      blurTimer = setTimeout(close, 150);
    }
    input.addEventListener('blur', deferClose, { signal });

    /**
     * Navigate the filtered rows or commit the current selection.
     * @private
     * @param {KeyboardEvent} event - Event delivered by the browser.
     * @returns {void}
     */
    function handleSearchKey(event) {
      if (event.key === 'Escape' && !popup.hidden) {
        event.preventDefault();
        event.stopPropagation();
        close();
        return;
      }
      if (event.key === 'Enter') {
        event.preventDefault();
        event.stopPropagation();
        if (popup.hidden) {
          open(input.value);
        } else {
          choose(nav.active);
        }
        return;
      }
      if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key) || popup.hidden && !event.key.startsWith('Arrow')) return;
      event.preventDefault();
      event.stopPropagation();
      const wasClosed = popup.hidden;
      if (wasClosed) open();
      const index = visible.indexOf(nav.active), last = visible.length - 1;
      const target = event.key === 'Home' ? 0 : event.key === 'End' ? last : wasClosed ? event.key === 'ArrowUp' ? last : 0 : (index + (event.key === 'ArrowDown' ? 1 : -1) + visible.length) % visible.length;
      activate(visible[target] || null, true);
    }
    input.addEventListener('keydown', handleSearchKey, { signal });

    /**
     * Preserve input focus while pressing the disclosure button.
     * @private
     * @param {MouseEvent} event - Event delivered by the browser.
     * @returns {void}
     */
    function preserveFocus(event) {
      return event.preventDefault();
    }
    toggle.addEventListener('mousedown', preserveFocus, { signal });

    /**
     * Toggle the searchable list and restore input focus.
     * @private
     * @returns {void}
     */
    function toggleSearch() {
      if (popup.hidden) {
        input.focus();
        open();
      } else close();
    }
    toggle.addEventListener('click', toggleSearch, { signal });
    select.addEventListener('change', refresh, { signal });
    return {
      refresh,
      close,
      /**
       * Refresh live option details without rebuilding the list.
       * @private
       * @returns {void}
       */
      refreshDetails() {
        details?.refresh(items);
        details?.tick(visible, popup.hidden);
      },
      /**
       * Cancel any deferred close.
       * @private
       * @returns {void}
       */
      dispose() {
        clearTimeout(blurTimer);
      },
    };
  }
})();

if (typeof module !== 'undefined' && module.exports) module.exports = btsUIDropdown;
