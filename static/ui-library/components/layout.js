/* global btsUIButton, btsUISwitch, btsUIIcons */
'use strict';

/**
 * Build the shared layout and status component factories.
 * @private
 * @returns {Object}
 */
var btsUILayout = (() => {
  const commonJS = typeof module !== 'undefined' && module.exports;
  const button = commonJS ? require('./button') : btsUIButton;
  const toggle = commonJS ? require('./switch') : btsUISwitch;

  /**
   * Append an element with optional classes and plain text.
   * @private
   * @param {(HTMLElement|DocumentFragment)} parent - Parent receiving the new element.
   * @param {string} tag - HTML tag to create.
   * @param {string} className - Additional CSS classes.
   * @param {string} text - Displayed or edited text.
   * @returns {HTMLElement} The component element.
   */
  function element(parent, tag, className, text) {
    const node = parent.ownerDocument.createElement(tag);
    if (className) node.className = className;
    if (text != null) node.textContent = text;
    parent.append(node);
    return node;
  }

  /**
   * Create a message card and expose its read receipt for later acknowledgement.
   * @alias btsUI.comment
   * @param {HTMLElement} parent - Container receiving the message.
   * @param {Object} options - Message content and receipt presentation.
   * @param {string} options.author - Display name of the sender.
   * @param {string} options.text - Plain text of the message.
   * @param {boolean} [options.read=false] - Whether the recipient has read the message.
   * @param {string} [options.unreadLabel] - Visible label for an unread message.
   * @param {string} [options.readLabel] - Accessible label for the read receipt.
   * @returns {{node: HTMLElement, markRead: Function}} Card and receipt updater.
   */
  function comment(parent, {author, text, read = false, unreadLabel = 'Ungelesen', readLabel = 'Gelesen'}) {
    const node = element(parent, 'span');
    node.dataset.btsUi = 'comment';
    node.dataset.read = 'false';
    const header = element(node, 'span', 'bts-ui-comment-header');
    element(header, 'span', 'bts-ui-comment-label', author);
    const receipt = element(header, 'span', 'bts-ui-comment-receipt', unreadLabel);
    element(node, 'span', 'bts-ui-comment-text', text);

    /**
     * Show the accessible check mark after the recipient confirms reading.
     * @returns {void}
     */
    function markRead() {
      const icons = commonJS ? require('./icons') : btsUIIcons;
      node.dataset.read = 'true';
      receipt.replaceChildren(icons.create('check', node.ownerDocument));
      receipt.setAttribute('role', 'img');
      receipt.setAttribute('aria-label', readLabel);
      receipt.title = readLabel;
    }
    if (read) markRead();
    return {node, markRead};
  }

  /**
   * Append a task card to an ordered or unordered list.
   * @alias btsUI.taskCard
   * @param {HTMLElement} parent - List that receives the item.
   * @returns {Object} Item and fields for its position, status, title, metadata and reason.
   */
  function taskCard(parent) {
    const node = element(parent, 'li');
    node.dataset.btsUi = 'card';
    node.dataset.variant = 'task';
    const heading = element(node, 'div', 'bts-ui-task-heading');
    const rank = element(heading, 'span');
    const status = element(heading, 'strong');
    const text = element(node, 'h3', 'bts-ui-task-title');
    const meta = element(node, 'p', 'bts-ui-task-meta');
    const reason = element(node, 'p', 'bts-ui-task-reason');
    return {node, rank, status, text, meta, reason};
  }

  /**
   * Append a badge with a semantic tone.
   * @alias btsUI.badge
   * @param {(HTMLElement|DocumentFragment)} parent - Parent receiving the new element.
   * @param {string} text - Displayed or edited text.
   * @param {Object} [options={}] - Configuration for this operation.
   * @param {string} [options.className] - Additional CSS classes.
   * @param {string} [options.tone] - Semantic status color.
   * @param {string} [options.variant] - Presentation variant.
   * @returns {HTMLSpanElement} The newly created span.
   */
  function badge(parent, text, {className, tone = 'neutral', variant} = {}) {
    const mark = element(parent, 'span', className, text);
    mark.dataset.btsUi = 'badge';
    mark.dataset.tone = tone;
    if (variant) mark.dataset.variant = variant;
    return mark;
  }

  /**
   * Create a move grip or an adjustable separator.
   * @alias btsUI.handle
   * @param {(HTMLElement|DocumentFragment)} parent - Parent receiving the new element.
   * @param {Object} options - Configuration for this operation.
   * @param {string} options.label - Human-readable control label.
   * @param {string} [options.title] - Heading or tooltip text.
   * @param {string} [options.className] - Additional CSS classes.
   * @param {boolean} [options.resize] - Create a resize separator instead of a move handle.
   * @param {number} [options.min] - Limit in the configured value unit.
   * @param {number} [options.max] - Limit in the configured value unit.
   * @param {(number|string|null)} [options.value] - Value to render or assign.
   * @returns {HTMLElement} The component element.
   */
  function handle(parent, {label, title = label, className, resize, min, max, value}) {
    const grip = element(parent, resize ? 'button' : 'span', className);
    grip.dataset.btsUi = 'handle';
    grip.dataset.variant = resize ? 'resize' : 'move';
    grip.title = title;
    if (resize) {
      grip.type = 'button';
      grip.setAttribute('role', 'separator');
      grip.setAttribute('aria-orientation', 'horizontal');
      grip.setAttribute('aria-label', title);
      for (const [key, number] of [['min', min], ['max', max], ['now', value]]) {
        if (number != null) grip.setAttribute('aria-value' + key, String(number));
      }
    } else grip.draggable = true;
    const icons = commonJS ? require('./icons') : btsUIIcons;
    grip.append(icons.create('grip', parent.ownerDocument));
    element(grip, 'span', '', label);
    return grip;
  }

  /**
   * Apply the drop-target appearance to an existing element.
   * @alias btsUI.dropTarget
   * @param {HTMLElement} node - Element to update or insert.
   * @param {Object} [options={}] - Configuration for this operation.
   * @param {boolean} [options.compact] - Use the compact presentation.
   * @returns {HTMLElement} The component element.
   */
  function dropTarget(node, {compact = false} = {}) {
    node.dataset.btsUi = 'drop-target';
    if (compact) node.dataset.variant = 'compact';
    return node;
  }

  /**
   * Append a labelled native link.
   * @alias btsUI.link
   * @param {(HTMLElement|DocumentFragment)} parent - Parent receiving the new element.
   * @param {Object} options - Configuration for this operation.
   * @param {string} options.label - Human-readable control label.
   * @param {string} options.href - Link destination.
   * @param {string} [options.className] - Additional CSS classes.
   * @returns {HTMLAnchorElement} The link appended to the parent.
   */
  function link(parent, {label, href, className}) {
    const anchor = element(parent, 'a', className, label);
    anchor.href = href;
    anchor.dataset.btsUi = 'link';
    return anchor;
  }

  /**
   * Create a frame for media, branding or device previews.
   * @alias btsUI.preview
   * @param {(HTMLElement|DocumentFragment)} parent - Parent receiving the new element.
   * @param {Object} [options={}] - Configuration for this operation.
   * @param {string} [options.variant] - Presentation variant.
   * @param {string} [options.label] - Human-readable control label.
   * @param {string} [options.className] - Additional CSS classes.
   * @returns {HTMLElement} The component element.
   */
  function preview(parent, {variant = 'media', label, className} = {}) {
    const box = element(parent, 'div', className);
    box.dataset.btsUi = 'preview';
    box.dataset.variant = variant;
    if (label) {
      box.setAttribute('role', 'group');
      box.setAttribute('aria-label', label);
    }
    return box;
  }

  /**
   * Set user-selected foreground and background colors on a preview.
   * @alias btsUI.setPreviewColors
   * @param {HTMLElement} box - Preview container.
   * @param {string} background - CSS color for the preview.
   * @param {string} foreground - CSS color for the preview.
   * @returns {void}
   */
  function setPreviewColors(box, background, foreground) {
    box.style.setProperty('--bts-preview-background', background || '#000000');
    box.style.setProperty('--bts-preview-foreground', foreground || '#aaaaaa');
  }

  /**
   * Create a labelled group of mutually exclusive media choices.
   * @alias btsUI.mediaGallery
   * @param {(HTMLElement|DocumentFragment)} parent - Parent receiving the new element.
   * @param {Object} options - Configuration for this operation.
   * @param {string} options.label - Human-readable control label.
   * @param {string} [options.className] - Additional CSS classes.
   * @param {string} [options.variant] - Presentation variant.
   * @returns {HTMLElement} The component element.
   */
  function mediaGallery(parent, {label, className, variant = 'media'}) {
    const grid = element(parent, 'div', className);
    grid.dataset.btsUi = 'media-gallery';
    grid.dataset.variant = variant;
    grid.setAttribute('role', 'radiogroup');
    grid.setAttribute('aria-label', label);
    return grid;
  }

  /**
   * Append a radio tile and expose its native input and preview container.
   * @alias btsUI.mediaChoice
   * @param {HTMLElement} grid - Gallery that owns the radio choices.
   * @param {Object} options - Configuration for this operation.
   * @param {string} options.name - Name identifying the requested item.
   * @param {(number|string|null)} options.value - Value to render or assign.
   * @param {string} options.title - Heading or tooltip text.
   * @param {string} [options.detail] - Explanatory text shown to the user.
   * @param {string} [options.status] - Optional status label for the media item.
   * @param {boolean} [options.checked] - Initial checked state.
   * @param {boolean} [options.disabled] - Disable user interaction.
   * @param {string} [options.className] - Additional CSS classes.
   * @returns {{input: HTMLInputElement, preview: HTMLElement}} The selectable radio input and its preview container.
   */
  function mediaChoice(grid, {name, value, title, detail, status, checked = false, disabled = false, className}) {
    const card = element(grid, 'label', className);
    card.dataset.btsUi = 'media-choice';
    card.dataset.variant = grid.dataset.variant;
    const input = element(card, 'input');
    Object.assign(input, {type: 'radio', name, value, checked, disabled});
    const preview = element(card, 'span', 'bts-media-preview');
    element(card, 'span', 'bts-media-title', title);
    if (detail) element(card, 'span', 'bts-media-detail', detail);
    if (status) badge(card, status, {tone: 'success'});
    return {input, preview};
  }

  /**
   * Apply the participant status tone without replacing the element.
   * @alias btsUI.person
   * @param {HTMLElement} node - Element to update or insert.
   * @param {string} tone - Semantic status color.
   * @returns {HTMLElement} The component element.
   */
  function person(node, tone) {
    if (node.dataset.btsUi !== 'person') node.dataset.btsUi = 'person';
    if (node.dataset.tone !== tone) node.dataset.tone = tone;
    return node;
  }

  /**
   * Synchronize the status icon and tone while preserving other children.
   * @alias btsUI.setStatusTone
   * @param {HTMLElement} mark - Status badge to update.
   * @param {string} tone - Semantic status color.
   * @returns {void}
   */
  function setStatusTone(mark, tone) {
    const name = {success: 'check', warning: 'clock', error: 'close', neutral: 'minus'}[tone] || 'minus';
    const previous = mark.firstElementChild;
    if (previous?.dataset.icon !== name) {
      const icons = commonJS ? require('./icons') : btsUIIcons;
      const symbol = icons.create(name, mark.ownerDocument);
      if (previous?.dataset.btsUi === 'icon') {
        previous.replaceWith(symbol);
      } else {
        mark.prepend(symbol);
      }
    }
    if (mark.dataset.tone !== tone) mark.dataset.tone = tone;
  }
  let fieldSequence = 0;

  /**
   * Create a labelled field with linked hints and return its input control.
   * @alias btsUI.field
   * @param {(HTMLElement|DocumentFragment)} parent - Parent receiving the new element.
   * @param {Object} options - Configuration for this operation.
   * @param {string} options.label - Human-readable control label.
   * @param {string} [options.description] - Explanatory text shown to the user.
   * @param {string} [options.unit] - Unit used for numeric duration values.
   * @param {string} [options.tag] - HTML tag to create.
   * @param {Object} [options.buttonOptions] - Options forwarded to the button factory.
   * @param {Object} [options.attributes] - Native control attributes keyed by name.
   * @param {string} [options.variant] - Use inline for adjacent controls, stacked for vertical fields, or compact-row for a row that stacks on small screens.
   * @param {string} [options.className] - Additional CSS classes.
   * @returns {HTMLElement} The component element.
   */
  function field(parent, {label, description, unit, tag = 'input', buttonOptions, attributes = {}, variant, className}) {
    const stacked = variant === 'stacked';
    const row = element(parent, stacked ? 'label' : 'div', className || (stacked || variant === 'inline' ? '' : 'settings-row'));
    row.dataset.btsUi = 'field';
    if (variant) row.dataset.variant = variant;
    const info = stacked ? row : element(row, 'div', 'settings-row-info');
    const title = element(info, stacked || tag === 'button' ? 'span' : 'label', 'settings-field-label', label);
    const controls = stacked ? row : element(row, 'div', 'settings-row-control');
    const control = tag === 'button' ? button.append(controls, buttonOptions) : element(controls, tag);
    for (const [name, value] of Object.entries(attributes)) {
      if (value !== false && value != null) control.setAttribute(name, value === true ? '' : value);
    }
    if (control.matches('input[type=file]')) button.enhanceFileInput(control);
    if (control.matches('input[type=checkbox][role=switch]')) toggle.enhance(control);
    if (!control.id) control.id = 'settings-field-' + ++fieldSequence;
    if (!stacked && tag !== 'button') title.htmlFor = control.id;

    const describedBy = (control.getAttribute('aria-describedby') || '').split(/\s+/).filter(Boolean);
    if (description) {
      const hint = element(info, 'p', 'settings-field-description', description);
      hint.id = control.id + '-description';
      describedBy.push(hint.id);
    }
    if (unit) {
      controls.classList.add('has-unit');
      const suffix = element(controls, 'span', 'settings-field-unit', unit);
      suffix.id = control.id + '-unit';
      describedBy.push(suffix.id);
    }
    if (describedBy.length) control.setAttribute('aria-describedby', describedBy.join(' '));
    return control;
  }

  /**
   * Append a fieldset and optional legend.
   * @alias btsUI.fieldset
   * @param {(HTMLElement|DocumentFragment)} parent - Parent receiving the new element.
   * @param {Object} options - Configuration for this operation.
   * @param {string} [options.title] - Heading or tooltip text.
   * @param {string} [options.className] - Additional CSS classes.
   * @param {string} [options.variant] - Presentation variant.
   * @returns {HTMLFieldSetElement} The appended fieldset, including its legend when supplied.
   */
  function fieldset(parent, {title, className, variant}) {
    const group = element(parent, 'fieldset', className);
    group.dataset.btsUi = 'fieldset';
    if (variant) group.dataset.variant = variant;
    if (title != null) element(group, 'legend', null, title);
    return group;
  }

  /**
   * Create a content card and expose the insertion points for its variant.
   * @alias btsUI.card
   * @param {(HTMLElement|DocumentFragment)} parent - Parent receiving the new element.
   * @param {Object} options - Configuration for this operation.
   * @param {string} options.title - Heading or tooltip text.
   * @param {string} [options.description] - Explanatory text shown to the user.
   * @param {string} [options.className] - Additional CSS classes.
   * @param {string} [options.headingClass] - Additional classes for this part of the component.
   * @param {string} [options.bodyClass] - Additional classes for this part of the component.
   * @param {string} [options.badgeText] - Text for the optional header badge.
   * @param {string} [options.badgeClass] - Additional classes for this part of the component.
   * @param {string} [options.badgeTone] - Semantic status color.
   * @param {boolean} [options.compact] - Use the compact presentation.
   * @param {string} [options.variant] - Presentation variant.
   * @param {string} [options.titleClass] - Additional classes for this part of the component.
   * @returns {{node: HTMLElement, body: HTMLElement, heading: (HTMLElement|null|undefined), caption: (HTMLElement|null|undefined), mark: (HTMLElement|null|undefined)}} Available insertion points for the chosen variant.
   */
  function card(parent, {
    title,
    description,
    className,
    headingClass,
    bodyClass,
    badgeText,
    badgeClass,
    badgeTone,
    compact = false,
    variant,
    titleClass,
  }) {
    const node = element(parent, variant === 'row' ? 'div' : 'section', className);
    node.dataset.btsUi = 'card';
    if (variant === 'row') {
      node.dataset.variant = 'row';
      if (compact) node.dataset.density = 'compact';
      return {node, body: node};
    }
    if (variant === 'group') {
      node.dataset.variant = 'group';
      const heading = title ? element(node, 'h4', titleClass, title) : null;
      if (heading) heading.classList.add('bts-ui-group-title');
      return {node, heading, caption: heading, body: node};
    }
    if (compact) {
      node.dataset.variant = 'compact';
      const heading = element(node, 'h2', 'bts-ui-tile-heading');
      const caption = element(heading, 'span', '', title);
      return {node, heading, caption, body: node};
    }
    const heading = element(node, 'header', headingClass);
    heading.classList.add('bts-ui-card-heading');
    const info = element(heading, 'div');
    const caption = element(info, 'h2', 'bts-ui-card-title', title);
    if (description) element(info, 'p', 'bts-ui-card-description', description);
    const mark = badgeText != null ? badge(heading, badgeText, {className: badgeClass, tone: badgeTone}) : null;
    const body = element(node, 'div', bodyClass);
    body.classList.add('bts-ui-card-body');
    return {node, heading, caption, mark, body};
  }

  /**
   * Append an action, navigation link or passive menu entry.
   * @alias btsUI.menuItem
   * @param {(HTMLElement|DocumentFragment)} parent - Parent receiving the new element.
   * @param {Object} options - Configuration for this operation.
   * @param {string} [options.label] - Human-readable control label.
   * @param {string} [options.href] - Link destination.
   * @param {Function} [options.action] - Action to invoke on activation.
   * @param {string} [options.className] - Additional CSS classes.
   * @param {string} [options.target] - Target browsing context for the link.
   * @param {number} [options.level] - Menu indentation level.
   * @param {boolean} [options.passive] - Render a non-interactive menu item.
   * @returns {HTMLElement} The component element.
   */
  function menuItem(parent, {label, href, action, className, target, level, passive = false}) {
    const item = element(parent, href ? 'a' : passive ? 'span' : 'button', className, label);
    item.dataset.btsUi = 'menu-item';
    if (href) {
      item.href = href;
      if (target) {
        item.target = target;
        item.rel = 'noopener';
      }
    } else if (!passive) item.type = 'button';
    if (level) item.dataset.level = level;
    if (action) item.addEventListener('click', action);
    return item;
  }

  /**
   * Append a visual and semantic separator to a menu.
   * @alias btsUI.menuSeparator
   * @param {(HTMLElement|DocumentFragment)} parent - Parent receiving the new element.
   * @param {string} className - Additional CSS classes.
   * @returns {HTMLHRElement} The separator appended to the menu.
   */
  function menuSeparator(parent, className) {
    const line = element(parent, 'hr', className);
    line.dataset.btsUi = 'menu-separator';
    return line;
  }

  /**
   * Create a disclosure menu with a trigger and an item container.
   * @alias btsUI.menu
   * @param {(HTMLElement|DocumentFragment)} parent - Parent receiving the new element.
   * @param {Object} options - Configuration for this operation.
   * @param {string} options.label - Human-readable control label.
   * @param {string} [options.icon] - Name in the shared icon registry.
   * @param {boolean} [options.iconOnly] - Render the action using just its symbol and accessible name.
   * @param {string} [options.group] - Name shared by mutually exclusive disclosure menus.
   * @param {boolean} [options.above] - Place the menu above its trigger.
   * @param {string} [options.className] - Additional CSS classes.
   * @param {string} [options.contentClass] - Additional classes for this part of the component.
   * @returns {{node: HTMLDetailsElement, trigger: HTMLElement, content: HTMLElement}} The disclosure, its summary and the container for menu entries.
   */
  function menu(parent, {label, icon, iconOnly = false, group, above = false, className, contentClass}) {
    const node = element(parent, 'details', className);
    node.dataset.btsUi = 'menu';
    if (group) node.setAttribute('name', group);
    if (above) node.dataset.placement = 'above';
    const trigger = element(node, 'summary');
    if (icon) trigger.append(icon);
    if (iconOnly) {
      trigger.setAttribute('aria-label', label);
      trigger.title = label;
    } else element(trigger, 'span', '', label);
    const content = element(node, 'div', contentClass);
    content.classList.add('bts-ui-menu-content');

    /**
     * Close the open menu on Escape and return focus to its summary.
     * @private
     * @param {KeyboardEvent} event - Event delivered by the browser.
     * @returns {void}
     */
    function closeOnEscape(event) {
      if (event.key !== 'Escape' || !node.open) return;
      event.preventDefault();
      event.stopPropagation();
      node.open = false;
      trigger.focus({preventScroll: true});
    }
    node.addEventListener('keydown', closeOnEscape);
    return {node, trigger, content};
  }

  /**
   * Install keyboard navigation on an existing tab list once.
   * @alias btsUI.tabs
   * @param {HTMLElement} list - Container for the tab buttons.
   * @param {Object} [options={}] - Presentation options.
   * @param {string} [options.variant] - Use workspace for top-level page tabs.
   * @returns {HTMLElement} The enhanced tab list.
   */
  function tabs(list, {variant} = {}) {
    if (variant) list.dataset.variant = variant;
    if (list.dataset.btsUi === 'tabs') return list;
    list.dataset.btsUi = 'tabs';
    list.setAttribute('role', 'tablist');

    /**
     * Move focus and activate an adjacent or boundary tab.
     * @private
     * @param {KeyboardEvent} event - Event delivered by the browser.
     * @returns {void}
     */
    function navigateTabs(event) {
      if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
      const items = [...list.querySelectorAll(':scope > [role=tab]:not(:disabled):not([hidden])')];
      if (!items.length) return;
      event.preventDefault();
      const current = items.indexOf(event.target.closest('[role=tab]') || list.querySelector('[aria-selected=true]'));
      const next = event.key === 'Home' ? 0 : event.key === 'End' ? items.length - 1 :
        (current + (event.key === 'ArrowRight' ? 1 : -1) + items.length) % items.length;
      items[next].focus();
      items[next].click();
    }
    list.addEventListener('keydown', navigateTabs);
    return list;
  }

  /**
   * Create an accessible banner with editable heading and message.
   * @alias btsUI.banner
   * @param {(HTMLElement|DocumentFragment)} parent - Parent receiving the new element.
   * @param {Object} options - Configuration for this operation.
   * @param {string} options.title - Heading or tooltip text.
   * @param {string} options.description - Explanatory text shown to the user.
   * @param {string} [options.id] - Element identifier for accessible references.
   * @param {string} [options.className] - Additional CSS classes.
   * @param {string} [options.variant] - Presentation variant.
   * @returns {{box: HTMLElement, heading: HTMLElement, message: HTMLParagraphElement}} The banner and its updatable text nodes.
   */
  function banner(parent, {title, description, id, className, variant}) {
    const box = element(parent, 'aside', className);
    box.dataset.btsUi = 'banner';
    if (variant) box.dataset.variant = variant;
    const content = element(box, 'div');
    content.setAttribute('role', variant === 'alert' ? 'alert' : 'status');
    const heading = element(content, 'strong', '', title);
    heading.id = id || 'bts-banner-title-' + ++fieldSequence;
    box.setAttribute('aria-labelledby', heading.id);
    const message = element(content, 'p', '', description);
    return {box, heading, message};
  }

  /**
   * Append a notice with a semantic tone and announcement role.
   * @alias btsUI.notice
   * @param {(HTMLElement|DocumentFragment)} parent - Parent receiving the new element.
   * @param {Object} options - Configuration for this operation.
   * @param {string} [options.text] - Displayed or edited text.
   * @param {string} [options.className] - Additional CSS classes.
   * @param {string} [options.tone] - Semantic status color.
   * @param {string} [options.role] - Role or leading icon for this variant.
   * @param {boolean} [options.inline] - Render a compact inline message.
   * @param {string} [options.variant] - Presentation variant.
   * @returns {HTMLParagraphElement} The appended notice with the requested tone and announcement role.
   */
  function notice(parent, {text, className, tone = 'info', role = 'status', inline = false, variant}) {
    const node = element(parent, 'p', className, text);
    node.dataset.btsUi = 'notice';
    node.dataset.tone = tone;
    if (inline || variant) node.dataset.variant = variant || 'inline';
    if (role) node.setAttribute('role', role);
    return node;
  }

  /**
   * Update an existing status message and its leading icon.
   * @alias btsUI.statusMessage
   * @param {HTMLElement} node - Element to update or insert.
   * @param {Object} options - Configuration for this operation.
   * @param {string} options.text - Displayed or edited text.
   * @param {string} options.tone - Semantic status color.
   * @param {string} options.icon - Name in the shared icon registry.
   * @returns {HTMLElement} The component element.
   */
  function statusMessage(node, {text, tone, icon}) {
    node.dataset.btsUi = 'notice';
    node.dataset.variant = 'status';
    node.dataset.tone = tone;
    node.setAttribute('role', 'status');
    if (node.firstElementChild?.getAttribute('data-icon') !== icon) {
      const icons = commonJS ? require('./icons') : btsUIIcons;
      node.replaceChildren(icons.create(icon, node.ownerDocument), node.ownerDocument.createElement('span'));
    }
    if (node.lastElementChild.textContent !== text) node.lastElementChild.textContent = text;
    return node;
  }

  /**
   * Append a message for an empty result or collection.
   * @alias btsUI.empty
   * @param {(HTMLElement|DocumentFragment)} parent - Parent receiving the new element.
   * @param {string} className - Additional CSS classes.
   * @param {string} text - Displayed or edited text.
   * @returns {HTMLParagraphElement} The paragraph displaying the empty-state message.
   */
  function empty(parent, className, text) {
    const node = element(parent, 'p', className, text);
    node.dataset.btsUi = 'empty';
    return node;
  }

  /**
   * Create a native details element ready for a summary and content.
   * @alias btsUI.disclosure
   * @param {(HTMLElement|DocumentFragment)} parent - Parent receiving the new element.
   * @param {string} className - Additional CSS classes.
   * @param {string} variant - Presentation variant.
   * @returns {HTMLDetailsElement} The native disclosure.
   */
  function disclosure(parent, className, variant) {
    const node = element(parent, 'details', className);
    node.dataset.btsUi = 'disclosure';
    if (variant) node.dataset.variant = variant;
    if (variant === 'group') {
      const icons = commonJS ? require('./icons') : btsUIIcons;
      element(node, 'summary').append(icons.create('chevron', node.ownerDocument));
    }
    return node;
  }

  /**
   * Insert a disclosure button before the other controls in a selection row.
   * A leaf receives a non-interactive spacer to keep adjacent controls aligned.
   * @alias btsUI.disclosureControl
   * @param {HTMLElement} parent - Row containing the label and selection controls.
   * @param {HTMLElement|null} target - Content whose hidden state is toggled, or null for a leaf.
   * @param {Object} options - Control configuration.
   * @param {string} options.label - Accessible name identifying the group.
   * @param {string} [options.className] - Optional application hook on the button.
   * @param {Function} [options.onToggle] - Receives the new expanded state.
   * @returns {HTMLElement} The inserted button or spacer.
   */
  function disclosureControl(parent, target, {label, className, onToggle}) {
    if (!target) {
      const spacer = parent.ownerDocument.createElement('span');
      spacer.setAttribute('aria-hidden', 'true');
      parent.prepend(spacer);
      return spacer;
    }
    const control = button.create({document:parent.ownerDocument, label, icon:'chevron', iconOnly:true, variant:'disclosure'});
    if (className) control.classList.add(className);
    if (!target.id) target.id = 'bts-ui-disclosure-' + ++fieldSequence;
    control.setAttribute('aria-controls', target.id);
    control.setAttribute('aria-expanded', String(!target.hidden));
    /**
     * Toggle the bound content and publish its expanded state.
     * @private
     * @returns {void}
     */
    function toggleContent() {
      target.hidden = !target.hidden;
      control.setAttribute('aria-expanded', String(!target.hidden));
      if (onToggle) onToggle(!target.hidden);
    }
    control.addEventListener('click', toggleContent);
    parent.prepend(control);
    return control;
  }

  /**
   * Render ordered portions of a labelled progress bar.
   * @alias btsUI.segments
   * @param {(HTMLElement|DocumentFragment)} parent - Parent receiving the new element.
   * @param {Object} options - Configuration for this operation.
   * @param {string} options.label - Human-readable control label.
   * @param {Array<Object>} options.parts - Ordered bar segments with percent and tone properties.
   * @param {string} [options.className] - Additional CSS classes.
   * @returns {HTMLElement} The component element.
   */
  function segments(parent, {label, parts, className}) {
    const meter = element(parent, 'div', className);
    meter.dataset.btsUi = 'segments';
    meter.setAttribute('role', 'img');
    meter.setAttribute('aria-label', label);
    let remaining = 100;
    for (const {percent, tone} of parts) {
      const part = element(meter, 'span');
      const width = Math.min(remaining, Math.max(0, Number(percent) || 0));
      part.dataset.tone = tone;
      part.style.width = width + '%';
      remaining -= width;
    }
    return meter;
  }

  /**
   * Append a native determinate or indeterminate progress indicator.
   * @alias btsUI.progress
   * @param {(HTMLElement|DocumentFragment)} parent - Parent receiving the new element.
   * @param {Object} options - Configuration for this operation.
   * @param {string} options.label - Human-readable control label.
   * @param {string} [options.className] - Additional CSS classes.
   * @param {(number|string|null)} [options.value] - Value to render or assign.
   * @param {number} [options.max] - Limit in the configured value unit.
   * @param {boolean} [options.wide] - Use the larger presentation.
   * @returns {HTMLProgressElement} The native progress indicator.
   */
  function progress(parent, {label, className, value, max = 1, wide = false}) {
    const node = element(parent, 'progress', className);
    node.dataset.btsUi = 'progress';
    node.setAttribute('aria-label', label);
    node.max = max;
    if (value != null) node.value = value;
    if (wide) node.dataset.variant = 'wide';
    return node;
  }

  /**
   * Group filters or actions using a shared toolbar variant.
   * @alias btsUI.toolbar
   * @param {(HTMLElement|DocumentFragment)} parent - Parent receiving the new element.
   * @param {string} className - Additional CSS classes.
   * @param {string} variant - Presentation variant.
   * @returns {HTMLElement} The component element.
   */
  function toolbar(parent, className, variant) {
    const node = element(parent, 'div', className);
    node.dataset.btsUi = 'toolbar';
    if (variant) node.dataset.variant = variant;
    return node;
  }

  /**
   * Apply a table variant and optional accessible name in place.
   * @alias btsUI.enhanceTable
   * @param {HTMLElement} node - Element to update or insert.
   * @param {Object} [options={}] - Configuration for this operation.
   * @param {boolean} [options.fixed] - Use fixed table layout.
   * @param {string} [options.label] - Human-readable control label.
   * @param {string} [options.variant] - Presentation variant.
   * @returns {HTMLTableElement} The configured table.
   */
  function enhanceTable(node, {fixed = false, label, variant} = {}) {
    node.dataset.btsUi = 'table';
    if (fixed) node.dataset.layout = 'fixed';
    if (variant) node.dataset.variant = variant;
    if (label) node.setAttribute('aria-label', label);
    return node;
  }

  /**
   * Append a table and apply its requested layout and semantics.
   * @alias btsUI.table
   * @param {(HTMLElement|DocumentFragment)} parent - Parent receiving the new element.
   * @param {string} className - Additional CSS classes.
   * @param {Object} options - Configuration for this component.
   * @param {string} [options.label] - Human-readable control label.
   * @param {boolean} [options.fixed] - Use fixed table layout.
   * @param {string} [options.variant] - Presentation variant.
   * @returns {HTMLTableElement} The configured table.
   */
  function table(parent, className, options) {
    return enhanceTable(element(parent, 'table', className), options);
  }

  /**
   * Create a labelled navigation landmark.
   * @alias btsUI.navigation
   * @param {(HTMLElement|DocumentFragment)} parent - Parent receiving the new element.
   * @param {Object} options - Configuration for this operation.
   * @param {string} options.label - Human-readable control label.
   * @param {string} [options.className] - Additional CSS classes.
   * @param {string} [options.variant] - Presentation variant.
   * @returns {HTMLElement} The component element.
   */
  function navigation(parent, {label, className, variant = 'bar'}) {
    const node = element(parent, 'nav', className);
    node.dataset.btsUi = 'navigation';
    node.dataset.variant = variant;
    node.setAttribute('aria-label', label);
    return node;
  }
  return {
    taskCard,
    comment,
    statusMessage,
    segments,
    banner,
    menuItem,
    menuSeparator,
    person,
    setStatusTone,
    preview,
    setPreviewColors,
    handle,
    dropTarget,
    link,
    mediaGallery,
    mediaChoice,
    badge,
    card,
    menu,
    tabs,
    notice,
    empty,
    disclosure,
    disclosureControl,
    progress,
    toolbar,
    table,
    enhanceTable,
    navigation,
    field,
    fieldset,
  };
})();

if (typeof module !== 'undefined' && module.exports) module.exports = btsUILayout;
