/* eslint-env browser */
'use strict';

var cflags = (() => {

/**
 * Append a keyboard-accessible country flag with its localized country name.
 * @param {HTMLElement} parentNode - Container for the flag.
 * @param {string} nationality - Country code used for the flag image.
 * @returns {HTMLButtonElement} Button retained during live row updates.
 */
function render_flag_el(parentNode, nationality) {
	const code = nationality || '??';
	const country = nationality ? countries.lookup(nationality) : 'Unbekannt';
	const img = parentNode.ownerDocument.createElement('img');
	img.src = '/static/flags/' + (nationality || 'unknown') + '.svg';
	img.alt = '';
	const button = btsUI.button.append(parentNode, {
		label: country + ' (' + code + ')', icon:img, iconOnly:true, variant:'image-inline',
	});
	button.dataset.nationality = code;
	button.addEventListener('click', event => {
		event.stopPropagation();
		btsUI.dialog.confirm({owner:button, returnFocus:button, title:'Nationalität',
			message:country + ' (' + code + ')', confirmLabel:'Schließen', acknowledge:true});
	});
	return button;
}

return {
	render_flag_el,
};

})();



/*@DEV*/
if ((typeof module !== 'undefined') && (typeof require !== 'undefined')) {
	var countries = require('./countries');
	var btsUI = require('../ui-library/ui-library');

    module.exports = cflags;
}
/*/@DEV*/
