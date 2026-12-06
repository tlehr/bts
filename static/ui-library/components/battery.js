/* global btsUIIcons */
'use strict';

/**
 * Live battery indicator returned by battery.create.
 * @interface btsUI.battery.Indicator
 * @property {HTMLElement} node - Gauge root to insert or update.
 */

/**
 * Build the battery indicator API.
 * @namespace btsUI.battery
 * @returns {Object}
 */
var btsUIBattery = (() => {
  const icons = typeof module !== 'undefined' && module.exports ? require('./icons') : btsUIIcons;

  /**
   * Append a battery gauge with an accessible text equivalent.
   * @alias btsUI.battery.create
   * @param {(HTMLElement|DocumentFragment)} parent - Parent receiving the new element.
   * @param {Object} [options={}] - Configuration for this operation.
   * @param {boolean} [options.compact] - Use the compact presentation.
   * @param {string} [options.unavailable] - Label for an unavailable battery reading.
   * @param {Function} [options.describe] - Formats accessible battery status from percentage and charging state.
   * @returns {btsUI.battery.Indicator} Live battery indicator returned by battery.create.
   */
  function create(parent, {compact = false, unavailable = 'Nicht verfügbar', describe} = {}) {
    const doc = parent.ownerDocument;

    /**
     * Append one styled layer of the battery gauge.
     * @private
     * @param {HTMLElement} owner - Gauge layer receiving the child node.
     * @param {string} name - Name identifying the requested item.
     * @returns {HTMLSpanElement} The newly created span.
     */
    function part(owner, name) {
      const node = doc.createElement('span');
      node.className = 'bts-ui-battery-' + name;
      owner.append(node);
      return node;
    }
    const node = doc.createElement('span');
    node.dataset.btsUi = 'battery';
    node.setAttribute('role', 'img');
    if (compact) node.dataset.variant = 'compact';
    parent.append(node);
    const gauge = part(node, 'gauge');
    gauge.setAttribute('aria-hidden', 'true');
    part(gauge, 'charge');

    /**
     * Create the percentage label and charging symbol for one layer.
     * @private
     * @param {HTMLElement} owner - Gauge layer receiving the child node.
     * @returns {{value: HTMLElement, bolt: HTMLSpanElement}}
     */
    function caption(owner) {
      const caption = part(owner, 'caption');
      const value = part(caption, 'value');
      const bolt = part(caption, 'charging');
      bolt.append(icons.create('bolt', doc));
      return {value, bolt};
    }
    const base = caption(gauge);
    const fill = part(gauge, 'fill');
    const filled = caption(fill);
    let previousPercent, previousCharging;

    /**
     * Update both gauge layers and the accessible description.
     * @alias btsUI.battery.Indicator#update
     * @param {(number|null)} percent - Battery charge from 0 to 100, or null when unavailable.
     * @param {boolean} [charging=false] - Whether the battery is charging.
     * @returns {void}
     */
    function update(percent, charging = false) {
      percent = Number.isFinite(percent) && percent >= 0 && percent <= 100 ? Math.round(percent) : null;
      if (percent === previousPercent && charging === previousCharging) return;
      previousPercent = percent;
      previousCharging = charging;
      const state = percent === null ? 'unknown' : percent < 10 ? 'critical' : percent < 25 ? 'low' : 'normal';
      node.className = 'is-' + state;
      node.classList.toggle('is-charging', charging && percent !== null && percent < 100);
      const label = describe ? describe(percent, charging) :
        (percent === null ? 'Akkustand nicht verfügbar' : 'Akku: ' + percent + ' Prozent') + (charging ? ' · wird geladen' : '');
      node.setAttribute('aria-label', label);
      node.title = label;
      fill.style.width = (percent ?? 0) + '%';
      fill.hidden = percent === null;
      for (const {value, bolt} of [base, filled]) {
        value.textContent = percent === null ? compact ? '—' : unavailable : percent + (compact ? '%' : ' %');
        bolt.hidden = !charging;
      }
    }
    update(null);
    return {node, update};
  }
  return {create};
})();

if (typeof module !== 'undefined' && module.exports) module.exports = btsUIBattery;
