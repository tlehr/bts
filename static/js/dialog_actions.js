/* global btsUI */
'use strict';

// Compatibility entry point for existing BTS callers.
var btsDialogActions = typeof module !== 'undefined' && module.exports ? require('../ui-library/components/dialog') : btsUI.dialog;
if (typeof module !== 'undefined' && module.exports) module.exports = btsDialogActions;
