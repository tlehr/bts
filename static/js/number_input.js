/* global ci18n, btsUI */
/* exported btsNumberInput */
'use strict';

var btsNumberInput = (() => {
    const text = key => typeof ci18n === 'function' ? ci18n('settings:number:' + key) : key;
    const component = typeof module !== 'undefined' && module.exports ? require('../ui-library/components/number') : btsUI.number;
    function attach(input, options) {
        if (input.btsNumber) return input.btsNumber;
        return component.attach(input, {labels:[text('increase'), text('decrease')], hint:text('editing'),
            fill:!!input.closest('.certificate-number-field,.accounting_item_stock,.checkout-item-fields'), ...options});
    }
    function observe(root) {
        // The text-based money and quantity fields use a comma or a point.
        // Test the same pattern as the native form, allowing a trailing separator while typing.
        root.addEventListener('beforeinput',event=>{
            const input = event.target;
            if (!input.matches?.('input[type=text][inputmode=decimal][pattern]') || !event.inputType.startsWith('insert')) return;
            const data = event.data ?? event.dataTransfer?.getData('text/plain');
            if (data == null) return;
            let draft = input.value.slice(0,input.selectionStart) + data + input.value.slice(input.selectionEnd);
            if (event.inputType === 'insertText' && /[.,]$/.test(draft)) draft += '0';
            if (!new RegExp('^(?:' + input.pattern + ')$').test(draft)) event.preventDefault();
        },true);
        function enhance(node) {
            if (node.nodeType !== 1 && node.nodeType !== 9 && node.nodeType !== 11) return;
            if (node.matches?.('input[type="number"]')) attach(node)?.sync();
            if (!node.firstElementChild) return;
            for (const input of node.querySelectorAll('input[type="number"]')) attach(input)?.sync();
        }
        enhance(root);
        const observer = new (root.ownerDocument || root).defaultView.MutationObserver(records => {
            const roots = new Set();
            for (const record of records) {
                if (record.type === 'attributes') {if (record.target.isConnected && ['INPUT','FIELDSET'].includes(record.target.tagName)) enhance(record.target);}
                else for (const node of record.addedNodes) if (node.nodeType === 1 && node.isConnected && (node.firstElementChild || node.tagName === 'INPUT')) roots.add(node);
            }
            for (const node of roots) {
                let covered = false;
                for (let parent = node.parentElement; parent; parent = parent.parentElement) if (roots.has(parent)) {covered = true;break;}
                if (!covered && !node.closest('.ls-probe-root,.ls-layout-probe,[data-ls-text-ruler]')) enhance(node);
            }
        });
        observer.observe(root, {subtree:true, childList:true, attributes:true, attributeFilter:['type', 'disabled', 'readonly']});
        return observer;
    }
    return {attach, createStepper:component.createStepper, observe};
})();

if (typeof module !== 'undefined' && module.exports) module.exports = btsNumberInput;
else document.addEventListener('DOMContentLoaded', () => btsNumberInput.observe(document.body));
