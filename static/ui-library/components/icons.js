/* exported btsUIIcons */
'use strict';

/**
 * Build the immutable icon registry and its rendering helpers.
 * @namespace btsUI.icons
 * @returns {Object}
 */
var btsUIIcons = (() => {
  const paths = {
    alert: '<path d="m12 3 10 18H2Z"/><path d="M12 9v5M12 17v1"/>',
    arrow: '<path d="M3 12h18m-6-6 6 6-6 6"/>',
    arrowDown: '<path d="M12 3v18m-6-6 6 6 6-6"/>',
    arrowLeft: '<path d="M21 12H3m6-6-6 6 6 6"/>',
    arrowUp: '<path d="M12 21V3m-6 6 6-6 6 6"/>',
    battery: '<rect x="2" y="6" width="18" height="12" rx="2"/><path d="M22 10v4"/>',
    bell: '<path d="M4 17h16l-2-3V9a6 6 0 0 0-12 0v5ZM10 21h4"/>',
    bolt: '<path d="m13 2-9 12h7l-1 8 10-12h-7Z"/>',
    calendar: '<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M7 2v6M17 2v6M3 11h18"/>',
    certificate: '<path d="M19 12V3H3v18h8M7 7h8M7 11h4"/><circle cx="16" cy="16" r="3"/><path d="m14 18-1 4 3-1 3 1-1-4"/>',
    chart: '<path d="M3 3v18h19M6 16l4-6 5 3 6-8"/>',
    check: '<path d="m5 12 4 4L20 5"/>',
    chevron: '<path d="m9 5 7 7-7 7"/>',
    clock: '<circle cx="12" cy="12" r="9"/><path d="M12 6v7l4 2"/>',
    close: '<path d="m6 6 12 12M6 18 18 6"/>',
    code: '<path d="m8 5-6 7 6 7M16 5l6 7-6 7M14 2l-4 20"/>',
    collapse: '<rect x="3" y="3" width="18" height="18" rx="2"/><path d="M9 3v18m7-12-3 3 3 3"/>',
    copy: '<rect x="8" y="8" width="13" height="13" rx="2"/><path d="M16 8V3H3v13h5"/>',
    court: '<g stroke-width="1"><path d="M6 1h12v22H6ZM7.5 1v22M16.5 1v22M6 3h12M6 8.5h12M6 15.5h12M6 21h12M12 1v7.5M12 15.5V23"/><path d="M3.5 12h17" stroke-width="1.5"/></g>',
    down: '<path d="m6 9 6 6 6-6"/>',
    docx: '<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8ZM14 2v6h6M7 12l2 7 3-5 3 5 2-7"/>',
    pdf: '<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8ZM14 2v6h6M8 13h8M8 17h5"/>',
    print: '<path d="M6 9V3h12v6M6 17H4a2 2 0 0 1-2-2v-4a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v4a2 2 0 0 1-2 2h-2M6 14h12v7H6ZM18 12h.01"/>',
    csv: '<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8ZM14 2v6h6"/><circle cx="12.5" cy="12" r="1.2" fill="currentColor" stroke="none"/><path d="M12.8 16c0 1.6-.7 2.6-2 3.2" stroke-width="2.2"/>',
    xlsx: '<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8ZM14 2v6h6M8 11h8v8H8ZM8 15h8M12 11v8"/>',
    download: '<path d="M12 2v14m-5-5 5 5 5-5M3 16v5h18v-5"/>',
    edit: '<path d="m15 3 6 6M4 20l4-1L21 6l-4-4L4 15Z"/>',
    export: '<path d="M12 3H3v18h18v-9M14 2h8v8m0-8L11 13"/>',
    eyeOff: '<path d="m3 3 18 18M10.6 10.6a2 2 0 0 0 2.8 2.8M9.9 5.2A12 12 0 0 1 21 12a15 15 0 0 1-3.2 4.1M6.3 6.3A15 15 0 0 0 3 12s3 7 9 7a11 11 0 0 0 5.7-1.7"/>',
    flag: '<path d="M5 22V3c5-5 9 5 15 0v12c-6 5-10-5-15 0"/>',
    flask: '<path d="M9 2h6M10 2v7l-7 11a1 1 0 0 0 1 2h16a1 1 0 0 0 1-2L14 9V2M7 15h10"/>',
    folder: '<path d="M3 5h7l2 3h9v13H3Z"/>',
    grip: '<circle cx="8" cy="5" r="1"/><circle cx="16" cy="5" r="1"/><circle cx="8" cy="12" r="1"/><circle cx="16" cy="12" r="1"/><circle cx="8" cy="19" r="1"/><circle cx="16" cy="19" r="1"/>',
    history: '<path d="M3 10a9 9 0 1 1 2 9M3 3v7h7M12 7v6l4 2"/>',
    home: '<path d="m3 10 9-7 9 7v10H3Z"/><path d="M9 20v-7h6v7"/>',
    info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v6M12 7v1"/>',
    layout: '<rect x="3" y="3" width="18" height="18" rx="2"/><path d="M3 9h18M16 9v12"/>',
    logs: '<path d="M8 6h13M8 12h13M8 18h13"/><circle cx="3" cy="6" r=".7"/><circle cx="3" cy="12" r=".7"/><circle cx="3" cy="18" r=".7"/>',
    maximize: '<path d="M8 3H3v5M16 3h5v5M3 16v5h5M21 16v5h-5"/>',
    mic: '<rect x="9" y="2" width="6" height="12" rx="3"/><path d="M5 10v2a7 7 0 0 0 14 0v-2M12 19v3M8 22h8"/>',
    minimize: '<path d="M3 8h5V3M21 8h-5V3M8 21v-5H3M16 21v-5h5"/>',
    monitor: '<rect x="3" y="3" width="18" height="13" rx="2"/><path d="M8 21h8M12 16v5"/>',
    more: '<circle cx="4" cy="12" r="1"/><circle cx="12" cy="12" r="1"/><circle cx="20" cy="12" r="1"/>',
    minus: '<path d="M5 12h14"/>',
    pause: '<path d="M8 4v16M16 4v16"/>',
    people: '<circle cx="9" cy="7" r="3"/><path d="M3 20v-3a6 6 0 0 1 12 0v3M16 4a3 3 0 0 1 0 6M17 13a5 5 0 0 1 4 5v2"/>',
    play: '<path d="m8 4 12 8-12 8Z"/>',
    plus: '<path d="M12 4v16M4 12h16"/>',
    refresh: '<path d="M20 9a8 8 0 0 0-14-5L3 7M3 2v5h5M4 15a8 8 0 0 0 14 5l3-3M21 22v-5h-5"/>',
    save: '<path d="M3 3h15l3 3v15H3ZM7 3v6h10V3M7 21v-7h10v7"/>',
    search: '<circle cx="10" cy="10" r="6"/><path d="m15 15 6 6"/>',
    server: '<rect x="3" y="3" width="18" height="7" rx="1"/><rect x="3" y="14" width="18" height="7" rx="1"/><path d="M7 6h1M7 17h1M12 6h6M12 17h6"/>',
    serviceJudge: '<path d="M4 4h13v7H4ZM7 2h13v7M4 7h13M17 7h3M12 11v8M6 22l6-3 6 3M12 19v3"/>',
    settings: '<path d="m10 3 4 0 1 3 3 1 3-1 2 4-2 2v3l1 2-3 3-3-1-2 1-1 3H9l-1-3-3-1-2 1-2-4 2-2v-3l-1-2 3-3 3 1 2-1Z"/><circle cx="12" cy="12" r="3"/>',
    sheet: '<rect x="4" y="3" width="16" height="18" rx="1"/><path d="M4 8h16M4 13h16M4 18h16M10 8v13"/>',
    shield: '<path d="m12 2 8 3v7c0 5-8 10-8 10S4 17 4 12V5Z"/><path d="m8 11 3 3 5-6"/>',
    sort: '<path d="M4 5h16M4 12h11M4 19h6"/>',
    speaker: '<path d="m11 3-6 5H2v8h3l6 5ZM15 8a6 6 0 0 1 0 8M18 4a11 11 0 0 1 0 16"/>',
    tablet: '<rect x="5" y="2" width="14" height="20" rx="2"/><path d="M10 18h4"/>',
    tabletOff: '<rect x="5" y="2" width="14" height="20" rx="2"/><path d="M10 18h4M3 3l18 18"/>',
    trash: '<path d="M3 6h18M9 6V3h6v3M5 6l1 15h12l1-15M10 10v7M14 10v7"/>',
    umpire: '<circle cx="9" cy="4" r="2"/><path d="M7 8h6v5h5v8M7 8v7h8M7 15v6M7 18h8M4 21h6"/>',
    upload: '<path d="M12 16V2m-5 5 5-5 5 5M3 16v5h18v-5"/>',
  };
  paths.tabletWaiting = '<g transform="translate(-2.6 .8) scale(.86)">' + paths.tablet + '</g>' +
  '<g transform="translate(12.5 10.5) scale(.51)" stroke-width="2.3">' + paths.clock + '</g>';
  /**
   * Registered icon names in catalog order.
   * @member {ReadonlyArray<string>} btsUI.icons.names
   */
  const names = Object.freeze(Object.keys(paths));

  /**
   * Look up the registered SVG markup, rejecting unknown names.
   * @private
   * @param {string} name - Registered icon name.
   * @returns {string}
   */
  function content(name) {
    if (!Object.hasOwn(paths, name)) throw new TypeError('Unknown icon: ' + name);
    return paths[name];
  }

  /**
   * Create a decorative SVG in the requested document.
   * @alias btsUI.icons.create
   * @param {string} name - Registered icon name.
   * @param {Document} [doc=globalThis.document] - Document in which to create or locate nodes.
   * @returns {SVGSVGElement} A new SVG owned by the requested document.
   */
  function create(name, doc = globalThis.document) {
    const svg = doc.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('aria-hidden', 'true');
    svg.setAttribute('focusable', 'false');
    svg.setAttribute('data-bts-ui', 'icon');
    svg.setAttribute('data-icon', name);
    svg.innerHTML = content(name);
    return svg;
  }

  /**
   * Append a court symbol with a visible number and optional accessible name.
   * @alias btsUI.icons.court
   * @param {(HTMLElement|DocumentFragment)} parent - Parent receiving the new element.
   * @param {number} number - Numeric value in the configured unit.
   * @param {Object} [options={}] - Configuration for this operation.
   * @param {boolean} [options.large] - Use the larger presentation.
   * @param {string} [options.label] - Human-readable control label.
   * @param {string} [options.className] - Additional CSS classes.
   * @returns {HTMLSpanElement} The newly created span.
   */
  function court(parent, number, {large = false, label, className = 'ls-resource-court'} = {}) {
    const node = parent.ownerDocument.createElement('span');
    node.className = className;
    node.dataset.btsUi = 'court';
    if (large) node.dataset.size = 'large';
    if (label) {
      node.setAttribute('role', 'img');
      node.setAttribute('aria-label', label);
    }
    node.textContent = number ?? '';
    parent.append(node);
    return node;
  }
  // Existing HTML templates supply their own surrounding SVG and layout.

  /**
   * Return registered SVG contents or the fallback information symbol.
   * @alias btsUI.icons.legacyContent
   * @param {string} name - Registered icon name.
   * @returns {string} SVG contents for the requested name, falling back to the information icon.
   */
  function legacyContent(name) {
    return Object.hasOwn(paths, name) ? paths[name] : paths.info;
  }
  return Object.freeze({names, create, court, legacyContent});
})();

if (typeof module !== 'undefined' && module.exports) module.exports = btsUIIcons;
