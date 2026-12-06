/* global btsUIIcons */
'use strict';

/**
 * Build the score and clock display API.
 * @private
 * @returns {Object}
 */
var btsUIReadouts = (() => {
  const icons = typeof module !== 'undefined' && module.exports ? require('./icons') : btsUIIcons;
  const scores = new WeakMap();

  /**
   * Create a span in the supplied document.
   * @private
   * @param {Document} doc - Document in which to create or locate nodes.
   * @param {string} className - Additional CSS classes.
   * @returns {HTMLSpanElement} The newly created span.
   */
  function span(doc, className) {
    const part = doc.createElement('span');
    part.className = className;
    return part;
  }

  /**
   * Update the displayed sets while retaining unchanged digit nodes.
   * @alias btsUI.score
   * @param {HTMLElement} node - Element to update or insert.
   * @param {(number|string|null)} value - Value to render or assign.
   * @returns {HTMLElement} The component element.
   */
  function score(node, value) {
    const doc = node.ownerDocument;
    const text = String(value ?? '');
    let view = scores.get(node);
    if (view?.text === text && view.first === node.firstChild) return node;
    const sets = text.trim().split(/[\s·]+/).filter(Boolean);

    /**
     * Check whether a set contains two numeric scores.
     * @private
     * @param {string} set - Candidate set score.
     * @returns {boolean}
     */
    function isSetScore(set) {
      return /^\d+:\d+$/.test(set);
    }
    if (!sets.length || !sets.every(isSetScore)) {
      if (node.textContent !== text) node.textContent = text;
      if (node.getAttribute('aria-label') !== text) node.setAttribute('aria-label', text);
      scores.set(node, {text, first: node.firstChild});
      return node;
    }
    if (!view?.sets || view.first !== node.firstChild) {
      node.replaceChildren();
      view = {sets: []};
      scores.set(node, view);
    }
    if (!node.classList.contains('ls-scoreline')) node.classList.add('ls-scoreline');
    if (node.dataset.btsUi !== 'score') node.dataset.btsUi = 'score';
    for (const [index, set] of sets.entries()) {
      let parts = view.sets[index];
      if (!parts) {
        const frame = span(doc, 'ls-set-score');
        const home = span(doc, 'score-home'), away = span(doc, 'score-away'), colon = span(doc, 'score-colon');
        home.append(doc.createTextNode(''));
        away.append(doc.createTextNode(''));
        colon.textContent = ':';
        frame.append(home, colon, away);
        node.append(frame);
        parts = {frame, home: home.firstChild, away: away.firstChild};
        view.sets.push(parts);
      }
      const [home, away] = set.split(':');
      if (parts.home.nodeValue !== home) parts.home.nodeValue = home;
      if (parts.away.nodeValue !== away) parts.away.nodeValue = away;
    }
    while (view.sets.length > sets.length) view.sets.pop().frame.remove();
    node.setAttribute('aria-label', text);
    view.text = text;
    view.first = node.firstChild;
    return node;
  }

  /**
   * Update a timer from a formatted value or an unsigned seconds count.
   * @alias btsUI.timer
   * @param {HTMLElement} node - Element to update or insert.
   * @param {(number|string|null)} value - Value to render or assign.
   * @returns {HTMLElement} The component element.
   */
  function timer(node, value) {
    const doc = node.ownerDocument;
    let text = String(value);
    if (/^\d+$/.test(text)) {
      const seconds = Number(text);
      text = Math.floor(seconds / 60) + ':' + String(seconds % 60).padStart(2, '0');
    }
    let time = node.querySelector('.timer-value');
    if (time && time.textContent === text) return time;
    if (!time) {
      const clock = icons.create('clock', doc);
      clock.classList.add('ico');
      time = span(doc, 'timer-value');
      time.append(span(doc, 'timer-sign'), span(doc, 'timer-digits'));
      node.replaceChildren(clock, time);
      node.dataset.btsUi = 'timer';
      node.setAttribute('role', 'timer');
    }
    const [sign, digits] = time.children;
    const negative = text.startsWith('-');
    const signText = negative ? '-' : '';
    if (sign.textContent !== signText) sign.textContent = signText;
    const parts = (negative ? text.slice(1) : text).match(/\d+|[^\d]+/g) || [];
    const existing = digits.childNodes;
    // Retain digit nodes while ticking to avoid triggering layout observers for each second.

    /**
     * Check whether an existing node can display the next timer part.
     * @private
     * @param {string} part - Digits or punctuation to display.
     * @param {number} index - Zero-based position in the collection.
     * @returns {boolean}
     */
    function hasMatchingNode(part, index) {
      return existing[index].nodeType === (/^\d/.test(part) ? 1 : 3);
    }
    if (existing.length === parts.length && parts.every(hasMatchingNode)) {
      /**
       * Update only changed timer digits or punctuation.
       * @private
       * @param {string} part - Digits or punctuation to display.
       * @param {number} index - Zero-based position in the collection.
       * @returns {void}
       */
      const updatePart = (part, index) => {
        const child = existing[index];
        const textNode = child.firstChild || child;
        if (textNode.nodeValue !== part) textNode.nodeValue = part;
      };
      parts.forEach(updatePart);
    } else {
      /**
       * Create a digit span or a literal punctuation node.
       * @private
       * @param {string} part - Digits or punctuation to display.
       * @returns {Node}
       */
      const createPart = (part) => {
        if (!/^\d/.test(part)) return doc.createTextNode(part);
        const number = span(doc, 'timer-number');
        number.textContent = part;
        return number;
      };
      digits.replaceChildren(...parts.map(createPart));
    }
    time.classList.toggle('timer-positive-long', !negative && text.length > 4);
    node.setAttribute('aria-label', text);
    return time;
  }
  return {score, timer};
})();

if (typeof module !== 'undefined' && module.exports) module.exports = btsUIReadouts;
