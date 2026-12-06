/* global btsUI */
'use strict';

// Select-only companion to the searchable official picker. Native form values
// and validation stay on the select; the button never opens a text keyboard.
// eslint-disable-next-line no-unused-vars -- Used by the classic browser scripts.
var btsChoicePicker = (() => {
 const instances = new Set();
 function create(select, options) {
  const picker = new btsUI.Dropdown(select, {
   ...options, label:select.closest('label')?.querySelector('.match_edit_field_label')?.textContent,
   viewport:select.closest('.edit_match_container'), onDestroy:instance => instances.delete(instance),
  });
  instances.add(picker);return picker;
 }
 function closeAll() {for (const picker of instances) picker.close();}
 function destroyAll() {for (const picker of instances) picker.destroy();}
 return {create, closeAll, destroyAll};
})();

if (typeof module !== 'undefined' && module.exports) module.exports = btsChoicePicker;
