/* global btsUI, ci18n */
'use strict';

// Preserve the settings API and its existing translations and description IDs.
var btsDurationInput = (() => {
    const duration = typeof module !== 'undefined' && module.exports ? require('../ui-library/components/duration') : btsUI.duration;
    function attach(input, options) {
        const unitElement = input.parentElement.querySelector(':scope > .settings-field-unit');
        return duration.attach(input, {unitElement, translate:(key, data) => ci18n('settings:duration:' + key, data), ...options});
    }
    return {attach, format:duration.format, parse:duration.parse};
})();
if (typeof module !== 'undefined' && module.exports) module.exports = btsDurationInput;
