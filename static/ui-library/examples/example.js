/* eslint-env browser */
/* global btsUI */
'use strict';

const venue = document.querySelector('#venue');
const opener = btsUI.button.append(document.querySelector('main'), {label: 'Spielort bearbeiten'});
let savedVenue = '';
opener.addEventListener('click', openEditor);

/**
 * Open an editor initialized with the most recently saved venue.
 * @returns {void}
 */
function openEditor() {
  const {dialog, content, form, footer, close} = btsUI.dialog.frame(opener, {title: 'Spielort bearbeiten'});
  const select = btsUI.field(content, {tag: 'select', label: 'Spielort', attributes: {name: 'venue', required: true}});
  select.add(new Option('Bitte wählen', ''));
  for (const name of ['Halle Nord', 'Halle Süd']) select.add(new Option(name, name));
  select.value = savedVenue;

  const picker = new btsUI.Dropdown(select, {searchable: true});
  const save = btsUI.button.append(footer, {label: 'Speichern', type: 'submit'});
  const editor = btsUI.dialog.create(form, {onUpdate: updateSave, confirmDiscard});
  form.addEventListener('submit', submit);
  dialog.addEventListener('cancel', requestClose);
  close.addEventListener('click', requestClose);
  dialog.addEventListener('close', cleanup, {once: true});
  dialog.showModal();

  /**
   * Enable saving while the form contains unsaved edits and is idle.
   * @param {{dirty: boolean, busy: (string|null)}} state - Current form state.
   * @returns {void}
   */
  function updateSave({dirty, busy}) {
    save.disabled = !dirty || !!busy;
  }

  /**
   * Ask the user whether to discard the current edits.
   * @returns {Promise<boolean>} True when the user chooses to discard.
   */
  function confirmDiscard() {
    return btsUI.dialog.confirm({owner: form, title: 'Änderungen verwerfen?',
      message: 'Der gewählte Spielort wurde noch nicht gespeichert.',
      confirmLabel: 'Verwerfen', cancelLabel: 'Weiter bearbeiten'});
  }

  /**
   * Persist the selected venue in memory and close the editor.
   * @param {SubmitEvent} event - Native validated form submission.
   * @returns {void}
   */
  function submit(event) {
    event.preventDefault();
    savedVenue = select.value;
    venue.textContent = savedVenue;
    editor.accept();
    dialog.close();
  }

  /**
   * Handle Escape and the close button through the same discard decision.
   * @param {Event} event - Close button click or native cancel event.
   * @returns {Promise<void>} Settles when the close decision has been handled.
   */
  async function requestClose(event) {
    event.preventDefault();
    if (await editor.canClose()) dialog.close();
  }

  /**
   * Release component listeners, remove the editor and restore keyboard focus.
   * @returns {void}
   */
  function cleanup() {
    picker.destroy();
    editor.destroy();
    dialog.remove();
    opener.focus();
  }
}
