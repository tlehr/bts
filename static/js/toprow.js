/* global btsUI */
'use strict';

var toprow = (function() {

function update_container(container, elems, with_sep) {
	uiu.empty(container);

	elems.forEach(function(el, idx) {
		if ((idx > 0) && (with_sep)) {
			uiu.el(container, 'span', 'toprow_sep', '>');
		}

		if (el.class === 'toprow_menu_separator') {
			btsUI.menuSeparator(container,'toprow_menu_separator');
			return;
		}

		if (el.items && Array.isArray(el.items)) {
			const {content:dropdown} = btsUI.menu(container,{label:el.label,group:'header-actions',
				className:'toprow_menu',contentClass:'toprow_menu_dropdown'});
			el.items.forEach(function(item) {
				if (item.class === 'toprow_menu_separator') {
					btsUI.menuSeparator(dropdown,'toprow_menu_separator');
					return;
				}
				const item_el = btsUI.menuItem(dropdown,{
					label:item.label,href:item.href,target:item.target,action:item.func,
					passive:!item.button && !item.func,className:'toprow_menu_item' + (item.class ? ' ' + item.class : ''),
				});
				item_el.dataset.label = item.label;
			});
			return;
		}

		const css_class = 'toprow_link' + ((el.func || el.href) ? ' vlink' : '') + (el.class ? (' ' + el.class) : '');
		let link;
		if (el.href) {
			link = btsUI.link(container, {href:el.href, label:el.label, className:css_class});
			link.dataset.variant = 'breadcrumb';
		} else if (el.func) {
			link = btsUI.button.append(container, {label:el.label, variant:'breadcrumb'});
			link.classList.add(...css_class.split(/\s+/));
		} else {
			link = uiu.el(container, 'span', css_class, el.label);
		}
		if (el.func) {
			link.addEventListener('click', el.func);
		}
	});
}

function set(elems, right_elems) {
	const left = uiu.qs('.toprow');
	uiu.show(left);
	update_container(left, elems, true);

	const right = uiu.el(left, 'div', 'toprow_right');
	if (!right_elems) {
		right_elems = [];
	}
	update_container(right, right_elems, false);
}

function hide() {
	const toprow = uiu.qs('.toprow');
	uiu.hide(toprow);
}

function link(href) {
	return function follow_link() {
		location.href = href;
	};
}

return {
	link,
	hide,
	set,
};

})();

/*@DEV*/
if ((typeof module !== 'undefined') && (typeof require !== 'undefined')) {
	var uiu = require('./uiu');

    module.exports = toprow;
}
/*/@DEV*/
