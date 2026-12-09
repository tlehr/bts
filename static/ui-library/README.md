# UI Library

Wiederverwendbare UI-Komponenten mit gemeinsamem CSS und nativen Formularelementen. Der Ordner enthält die vollständige Library und kann in ein anderes Projekt kopiert werden. Er benötigt weder BTS-Code noch ein UI-Framework, einen Paketmanager oder einen Build-Schritt.

## Dateien und Schnittstelle

| Datei | Aufgabe |
| --- | --- |
| `ui-library.js` | Öffentlicher Einstieg `btsUI` mit Komponenten und gelber Markierung. |
| `components/icons.js` | Gemeinsame SVG-Symbolformen für Buttons. |
| `components/dropdown.js` | Einzelauswahl mit optionaler Textsuche. |
| `components/duration.js` | Zeitdauer in Minuten und Sekunden mit editierbaren Zeitanteilen. |
| `components/number.js` | Native Zahlenfelder mit gemeinsamen Pfeilbuttons und Tastaturbedienung. |
| `components/button.js` | Text- und Symbolbuttons erstellen. |
| `components/text.js` | Vorhandene einzeilige Text- und Passwortfelder gestalten. |
| `components/switch.js` | Ein/Aus-Schalter erstellen oder vorhandene Checkboxen erweitern. |
| `components/readouts.js` | Uhr mit segmentierten Ziffern und Spielstand mit ausgerichteten Sätzen. |
| `components/battery.js` | Akkustand in Standard- und Kompaktgröße mit Ladeanzeige und Warnschwellen. |
| `components/layout.js` | Karten, Kacheln, Menüs, Navigation, Reiter, Formularzeilen, Statusanzeigen, Filterleisten und Tabellen. |
| `components/dialog.js` | Dialograhmen, Bestätigung und Lebenszyklus für Formularaktionen. |
| `components/native.js` | Native Checkboxen, Optionsfelder, Datums-, Zeit- und Farbwähler, Schieberegler und Selects. |
| `ui-library.css` | Gemeinsame Komponentendarstellung, Zustände, Fokus, Bewegungseinstellungen und Markierung. |

Die Library enthält keine Turnierdaten, Netzwerkaufrufe, Anwendungsrouten oder Speicherung von Einstellungen. Die Katalogbeispiele stehen in `static/js/ui_catalog.js`, das Seitenlayout in `static/css/ui_catalog.css`. Der Admin-Einstieg `static/js/admin_ui.js` speichert die Markierung im Browser und synchronisiert sie zwischen geöffneten Ansichten.

## In einem Projekt einbinden

Die Pfade richten sich nach dem Zielprojekt. Die Komponenten werden vor dem öffentlichen Einstieg geladen:

```html
<link rel="stylesheet" href="/ui-library/ui-library.css">
<script src="/ui-library/components/switch.js"></script>
<script src="/ui-library/components/native.js"></script>
<script src="/ui-library/components/text.js"></script>
<script src="/ui-library/components/icons.js"></script>
<script src="/ui-library/components/button.js"></script>
<script src="/ui-library/components/number.js"></script>
<script src="/ui-library/components/duration.js"></script>
<script src="/ui-library/components/dropdown.js"></script>
<script src="/ui-library/components/layout.js"></script>
<script src="/ui-library/components/readouts.js"></script>
<script src="/ui-library/components/battery.js"></script>
<script src="/ui-library/components/dialog.js"></script>
<script src="/ui-library/ui-library.js"></script>
```

In einer CommonJS-Umgebung steht dieselbe Schnittstelle über `require('./ui-library/ui-library')` zur Verfügung. Beim Laden wird kein DOM benötigt; Komponenten arbeiten mit dem übergebenen Dokument oder standardmäßig mit `globalThis.document`.

## In einem zweiten Projekt ausprobieren

Kopiere den gesamten Ordner einschließlich `assets/` und öffne [examples/index.html](examples/index.html) im Browser. Das Beispiel lässt sich direkt vom Dateisystem ausführen. In [example.js](examples/example.js) öffnet ein Button einen modalen Dialog mit durchsuchbarer Pflichtauswahl. Speichern übernimmt den Spielort für die Dauer der Sitzung. Escape und der Schließen-Button fragen bei Änderungen nach. Das Beispiel stellt beim Schließen den Fokus wieder her und gibt die Komponenten frei.

| Baustein | Verantwortung bei der Integration |
| --- | --- |
| `dialog.frame(owner, options)` | Erstellt den Rahmen im Dokument des übergebenen Elements. Mit `dialog.showModal()` öffnen. Das native `cancel`-Ereignis und den Schließen-Button an dieselbe Schließentscheidung anbinden. |
| `dialog.create(form, options)` | Liefert den Formularcontroller. `onUpdate` erhält den aktuellen Zustand, `accept()` übernimmt einen erfolgreich gespeicherten Stand, `canClose()` prüft laufende Aktionen und ungespeicherte Änderungen. Beim Abbau `destroy()` aufrufen. |
| `dialog.confirm(options)` | Liefert ein Promise für die Entscheidung. Als `owner` das verbundene Formular übergeben, für eine Auswahl beide Aktionen beschriften. |
| `dialog.overlay(owner, options)` und `dialog.panel(overlay, options)` | Erstellen einen anwendungsgesteuerten Dialog. Die Anwendung verwaltet Öffnen, Hintergrundinteraktion, Tastaturfokus, Escape und Abbau. |
| `new btsUI.Dropdown(select, options)` | Optionen am nativen Select pflegen. Die offene Liste bleibt im umgebenden nativen Dialog. Bei ungültiger Pflichtauswahl erhält die sichtbare Bedienfläche den Fokus. Vor dem Entfernen `destroy()` aufrufen. |

Der Standardvergleich für Formularänderungen berücksichtigt mehrfach verwendete Feldnamen, die Reihenfolge ihrer Werte und Änderungen der Dateiauswahl. Ein natives `form.reset()` stellt bei Zeitdauerfeldern den formatierten Vorgabewert und dessen Gültigkeit wieder her.

Das eigenständige Beispiel und die BTS-Browserprüfungen laufen in Chrome. Die Library verwendet unter anderem native Dialoge, `AbortController`, `MutationObserver` und CSS `:has()`. Für Firefox und Safari liegt hier kein Prüfergebnis vor. Texte wie Platzhalter, Aktionsbeschriftungen und Fehlermeldungen lassen sich über die Optionen der jeweiligen Komponente anpassen.

### API-Referenz erzeugen

Aus dem Repository-Stamm erzeugt folgender Befehl eine HTML-Referenz mit einer Seite je öffentlichem Namensraum und Controller. Der Zielordner ist frei wählbar.

```sh
npx --yes --package=jsdoc@4 jsdoc -r static/ui-library/components static/ui-library/ui-library.js -d /tmp/bts-ui-api
```

Öffne anschließend `/tmp/bts-ui-api/index.html`. JSDoc wird nur für die Erzeugung benötigt. Die JavaScript-Quellen enthalten englische JSDoc-Kommentare. Öffentliche Funktionen sind unter `btsUI` dokumentiert. Interne Hilfsfunktionen tragen `@private`. Parameter für Optionsobjekte sind als `options.name` beschrieben.

## Karten, Menüs und Formulare

```js
const {body} = btsUI.card(container, {title: 'Spielorte', badgeText: '6 Felder'});
const menu = btsUI.menu(body, {label: 'Aktionen', group: 'spielorte'});
btsUI.button.append(menu.content, {label: 'Bearbeiten', icon: 'edit'});
const name = btsUI.field(body, {label: 'Hallenname', attributes: {name: 'venue'}});
btsUI.text.enhance(name);
```

`card` unterstützt mit `compact: true` die Kachelansicht. `variant: 'group'` gruppiert Felder unter einem gemeinsamen Titel. `variant: 'row'` stellt eine Person als schmale Karte dar. Ein Menü liefert `node`, `trigger` und `content`. Menüs derselben Gruppe schließen einander, Escape gibt den Fokus an den Auslöser zurück. `navigation(parent, {label, variant})` erzeugt einen Navigationsbereich. `tabs(list)` ergänzt die Tastaturbedienung einer Reiterleiste. Die Anwendung verbindet die Reiter über `aria-controls` mit ihren Panels und aktualisiert Auswahl und Tabulatorreihenfolge beim Aktivieren.

`toolbar(parent, className)` gruppiert Filter und Aktionen. Bei `grouped-actions` überspannt der erste Button links zwei Einzelaktionen einschließlich ihres Abstands. Die Toolbar-Variante `stacked` ordnet Gruppen untereinander mit 12 px Abstand an. `table(parent, className, {label, fixed})` erzeugt eine Datentabelle. Die Varianten `compact` und `schedule` unterstützen dichte Listen und Spielpläne. Mit `enhanceTable(table, options)` wird eine vorhandene Tabelle übernommen. Bei `grouped` erhält jede zusammengehörige Gruppe ein eigenes `tbody`. Überschriften und Zellen sind am Textanfang ausgerichtet. Mit `data-align="center"` oder `data-align="end"` an den jeweiligen `th` und `td` werden Inhalte zentriert oder am Textende mit gleich breiten Ziffern dargestellt. Senkrechte Linien trennen die Spalten, waagerechte Linien die Gruppen. Das Attribut `data-tone` am `tbody` färbt die ganze Gruppe einschließlich verbundener Zellen ein. Die Werte `success`, `error` und `warning` stehen für Hellgrün, Hellrot und Hellocker. Mit `data-tone="success"` oder `data-tone="error"` am `tr` erhalten die Zellen der jeweiligen Zeile einen farbigen Hintergrund. Gemeinsame Zellen übernehmen die Gruppenfarbe und können sich mit `rowSpan` über mehrere Zeilen erstrecken. Die Variante `responsive` zeigt Zeilen bis 700 px als zweispaltiges Raster. Ein `span.bts-ui-cell-label` mit `aria-hidden="true"` wiederholt dann die Spaltenüberschrift sichtbar in der Zelle. Spaltenköpfe und Daten fügt der Aufrufer ein. `badge(parent, text, {tone})`, `notice(parent, {text, tone, role})` und `empty(parent, className, text)` zeigen kurze Zustände, Rückmeldungen und Leertexte. Die Badge-Variante `match-state` kennzeichnet Spielzustände über `tone` (z. B. `oncourt`, `preparation` und `finished`). Die Vorbereitungsfarbe kann über `--game-preparation-color` aus dem Spielplan übernommen werden. `text.observe(container, {native: btsUI.native})` erfasst auch nachträglich eingesetzte Formularelemente und liefert eine Funktion zum Abmelden.

`battery.create(parent, {compact})` gibt eine Akkuanzeige mit `update(percent, charging)` zurück. Die Anzeige akzeptiert 0 bis 100 Prozent und zeigt für einen fehlenden Wert einen eigenen Zustand. `timer(node, value)` aktualisiert eine Uhr aus Sekunden oder formatiertem Text. `score(node, value)` aktualisiert einen Spielstand wie `21:18 · 19:21`. Beide aktualisieren beim nächsten Wert die vorhandenen Ziffern.

`disclosure(parent, className)` erzeugt einen nativen aufklappbaren Bereich. Als erstes Kind wird ein `summary` mit der Beschriftung eingesetzt. `progress(parent, {label, max, value})` erzeugt eine Fortschrittsanzeige. Ohne `value` zeigt sie einen laufenden Vorgang unbekannter Dauer.

Für die Hauptreiter einer Seite verwendet `btsUI.tabs(list, {variant: 'workspace'})` gemeinsame Abstände von je 20 px vor den Reitern und nach der Trennlinie. Die maximale Breite kann das Projekt über `--bts-ui-workspace-width` vorgeben.

Für Seiten mit Statusanzeige gruppiert die Toolbar-Variante `workspace-tabs` eine mit `btsUI.tabs(list)` erweiterte Reiterleiste und ein Status-Badge als Geschwister. Sie verwendet dieselben Seitenabstände. Bis 600 px Fensterbreite erscheint der Status unter den Reitern.

Bei `btsUI.field(parent, {label, variant: 'inline', attributes})` sitzt das Bedienelement mit 8 px Abstand rechts neben der Beschriftung. Die Variante eignet sich für einen einzelnen Schalter in einer Aktionsleiste.

### Kommentarkacheln und Auftragskarten

`btsUI.comment(parent, {author, text, read, unreadLabel, readLabel})` erzeugt eine Kommentarkachel mit Absender und Text. Die optionalen Statusbeschriftungen lauten standardmäßig „Ungelesen“ und „Gelesen“. Nach bestätigter Lesebestätigung aktualisiert `markRead()` am Rückgabewert Farbe, Symbol und zugängliche Beschriftung. Weitere Aktionen lassen sich an `node` anfügen.

`btsUI.taskCard(list)` fügt einer Liste einen Auftrag hinzu. Der Rückgabewert enthält `node`, `rank`, `status`, `text`, `meta` und `reason`. Die Anwendung setzt die Texte und kann mit `node.dataset.tone` die Zustände `warning` oder `error` hervorheben.

## Dropdowns

`new btsUI.Dropdown(select, {label: 'Spielstatus'})` erweitert ein natives Select. Für ein durchsuchbares Feld setze `searchable: true`. `role` benennt das Library-Icon am Suchfeld, `optionIcon(option)` kann pro Eintrag ein Icon liefern. Über `selectedText(option)` kann das geschlossene Suchfeld einen kürzeren Namen als die Trefferliste anzeigen. Die einfache Auswahl zeigt native `optgroup`-Gruppen mit ihrer Beschriftung an. Die Tastaturnavigation springt direkt zwischen den auswählbaren Einträgen. Für reine Textlisten wie die Teilnehmer-Regel kombinieren die Einstellungen `libraryButton: true` und `showSymbol: false`. Getippte Anfangsbuchstaben springen zum passenden Eintrag, Enter übernimmt ihn. Bei der einfachen Auswahl bestimmt `data-icon` an der Option das Symbol. Mit `searchPlaceholder` und `emptyText` lassen sich Suchhinweis und Leermeldung übersetzen.

Der gewählte Wert und das Änderungsereignis gehören zum Select. `beforeOpen()` kann die Optionen aktualisieren. Nach programmatischen Änderungen gleicht `dropdown.refresh()` die Anzeige ab. `dropdown.close()` schließt die Liste und `dropdown.destroy()` entfernt die Erweiterung einschließlich der am Dokument eingehängten Liste. Mit `viewport` lässt sich ein scrollender Dialogbereich als sichtbare Grenze angeben.

Für Freitext erweitert dieselbe Klasse ein natives Textfeld. Bei `new btsUI.Dropdown(input, {minQueryLength: 2, getMatches})` erhält `getMatches(query)` den normalisierten Suchtext ab zwei Zeichen. Jeder Treffer liefert `label` und optional `text` für den übernommenen Wert. `getLeadingOptions()` und `getTrailingOptions()` liefern unabhängig von der Eingabelänge weitere Einträge, etwa Warteliste und Freigabe. `onSelect(option)` übernimmt zugehörige IDs, `onInput(value)` verarbeitet manuelle Eingaben. Escape schließt die Liste und erhält den Entwurf.

## Buttons und Symbolknöpfe

`btsUI.button.create({label, variant, type, disabled, icon, iconOnly})` erzeugt einen nativen Button. Standardmäßig ist er eine Nebenaktion mit `type="button"`. Für eine Hauptaktion verwende `variant: "primary"`, für eine Formularbestätigung zusätzlich `type: "submit"`. Mit `compact: true` erhält der Button weniger seitlichen Innenabstand für Listen und Werkzeugleisten. Einzeilige Textbuttons behalten dabei dieselbe Höhe von 34 Pixeln. Mit `icon: "edit"` zeichnet die Library den Bearbeiten-Stift. Alle verfügbaren Symbole und ihre Namen stehen im Abschnitt **Icons** des Katalogs. Dieser liest die Namen aus `btsUI.icons.names`. Ein einzelnes SVG erzeugt `btsUI.icons.create("edit")`. Die Übergabe eines vorhandenen DOM-Knotens wird ebenfalls unterstützt. Bei `iconOnly: true` wird das Label als zugänglicher Name und Tooltip verwendet.

Mit `btsUI.button.append(container, options)` wird der Button direkt eingesetzt. `btsUI.button.setLabel(button, label)` aktualisiert seine Beschriftung. `btsUI.button.enhanceFileInput(input)` gestaltet die native Schaltfläche für die Dateiauswahl. Die Varianten `danger` und `warning` kennzeichnen destruktive Aktionen und Warnungen. `tab` verwendet `aria-selected` für den aktiven Reiter, `choice` für die Auswahl eines Werts mit dem aktuellen Zustand in `aria-pressed` und `step` für die Pfeile eines Zahlen- oder Zeitfelds. Bei laufenden Aktionen mit `aria-busy="true"` dreht sich das Aktualisieren-Symbol, sofern Bewegung erlaubt ist.

## Ein/Aus-Schalter

```js
const label = document.createElement('label');
const input = btsUI.switch.create({
    name: 'notifications',
    checked: true,
});
label.append(input, document.createTextNode('Benachrichtigungen'));
document.body.append(label);
input.addEventListener('change', () => {
    // input.checked enthält den neuen Wert.
});
```

Jeder Schalter benötigt eine Beschriftung: ein umschließendes `label`, ein über `for` und `id` zugeordnetes Label oder die Option `label` für einen zugänglichen Namen. Anordnung und Hilfetexte übernimmt die einbindende Anwendung.

| Option von `create` | Bedeutung |
| --- | --- |
| `document` | Zieldokument; standardmäßig `globalThis.document`. |
| `name`, `id` | Native Formularattribute, jeweils optional. |
| `label`, `describedBy` | Optionaler zugänglicher Name über `aria-label` und Hilfetext über `aria-describedby`. |
| `checked` | Anfangswert, standardmäßig `false`; auch Ausgangswert für das native Zurücksetzen des Formulars. |
| `disabled` | Sperrt die Bedienung, standardmäßig `false`. |
| `paused` | Stellt eine übergeordnet pausierte Einstellung grau dar; der Schalter bleibt bedienbar. |

`create` gibt ein natives `HTMLInputElement` vom Typ `checkbox` mit `role="switch"` zurück. Wert, Validierung, FormData, Formularreset sowie `input`- und `change`-Ereignisse folgen dem Browserverhalten. Eine programmgesteuerte Änderung von `checked` löst wie bei einer gewöhnlichen Checkbox kein Ereignis aus.

Vorhandene Checkboxen lassen sich erweitern:

```js
const original = document.querySelector('input[name=notifications]');
btsUI.switch.enhance(original);
btsUI.switch.setPaused(original, true);
```

`enhance` erhält den DOM-Knoten einschließlich Name, Beschriftungen, Wert und Listenern. Mehrmaliges Aufrufen ist möglich. `setPaused(input, false)` hebt die graue Darstellung wieder auf, ohne den gespeicherten Wert oder `disabled` zu ändern. Ein erklärender Hilfetext zur Pause gehört zur Anwendung.

## Gestaltung

Die Library kennzeichnet ihre Komponenten mit `data-bts-ui` und eigenen Klassen. Interne Klassen wie `settings-row-control` erhalten ihre Gestaltung innerhalb der zugehörigen Komponente. Die CSS-Datei registriert die mitgelieferte Schrift „BTS Segment“ für die Ziffernanzeige.

Das gesamte Aussehen einer Komponente gehört in `ui-library.css`, einschließlich Schrift, Symbolgröße und Zuständen. Seiten melden Zustände wie `disabled` oder `paused` über die Komponentenschnittstelle. Seiten-CSS steuert die Anordnung über die umgebenden Container. Neue Darstellungsvarianten werden in der Library definiert und im Katalog gezeigt.

## Gelbe Markierung

```js
btsUI.setHighlight(true);       // einschalten
btsUI.isHighlighted();          // aktuellen Zustand lesen
btsUI.setHighlight(false);      // ausschalten
btsUI.setHighlight(true, doc);  // bei Bedarf ein anderes Dokument markieren
```

Die Markierung gilt für Komponenten mit `data-bts-ui` im jeweiligen Dokument, einschließlich später erzeugter Schalter und Dialoginhalte. Sie verändert keine Werte oder Abmessungen. Die Schalterstellung bleibt am dunklen Knopf erkennbar, gesperrte Schalter erhalten einen gestrichelten Rand. Beim Ausschalten kehrt die reguläre Gestaltung zurück. Druckausgaben erhalten keine gelben Hintergründe.

Die Library speichert diese Auswahl nicht selbst. Die Anwendung entscheidet, ob sie den Zustand etwa im Browserspeicher ablegt und zwischen Seiten oder Tabs synchronisiert.

## Prüfung in BTS

`npm run test:admin-ui-library` prüft die produktiven Verwendungen, den Katalog, Tastaturbedienung, Markierung, Neuladen, Speicherung und eine schmale Ansicht. Ein separates Dokument lädt ausschließlich die Library-Dateien und prüft dort Formularverhalten, spätere Komponenten, reduzierte Bewegung und hohen Kontrast.

## Zahlenfelder

`btsUI.number.attach(input, {labels:['Erhöhen', 'Verringern']})` erweitert ein natives Zahlenfeld. Grenzen und Schrittweite kommen aus `min`, `max` und `step`. Umschalt verzehnfacht einen Pfeilschritt. Mit `fill: true` füllt das Feld die verfügbare Breite. Änderungen lösen die nativen Ereignisse `input` und `change` aus.

## Zeitdauerfelder

`btsUI.duration.attach(input, {unit:'milliseconds', intervalMs:1, value:125})` zeigt `0:00,125` an. `unit` legt die Einheit für Werte und Grenzen fest und unterstützt `milliseconds`, `seconds` (Standard) und `minutes`. Mit `nullable:true` ist ein leeres Feld zulässig, mit `signed:true, min:null` auch ein negativer Zeitversatz. `translate(key, data)` liefert bei Bedarf eigene Hinweise, Pfeilbeschriftungen und Fehlermeldungen.

Links und rechts wählen einen Zeitanteil aus. Auf und ab ändern den markierten Anteil, mit Umschalt ändern sie die Minuten. `read()` liefert den Wert in der gewählten Einheit, `write(value)` setzt ihn und `validate()` prüft Format und Grenzen.

Zeitdauerfelder richten ihre Breite nach dem längsten darstellbaren Wert innerhalb der Feldgrenzen aus. Ohne explizites Maximum gilt `99:59,99`. Bei vorzeichenbehafteten Feldern mit offener Untergrenze gilt entsprechend `-99:59,99`. Die Schrittweite `intervalMs` wird in ganzen Millisekunden angegeben und gilt ab null in beide Richtungen. Der Standard ist 1000 (ganze Sekunden). Bei 500 sind halbe Sekunden zulässig, bei 1 Millisekunden. Das Feld reserviert nur die dafür benötigten Nachkommastellen.

Bei der direkten Eingabe prüfen Zahlen- und Zeitdauerfelder die konfigurierte Schrittweite. Erforderliche Zwischenschritte wie `0,2` auf dem Weg zu `0,25` lassen sich tippen. Beim Abschließen der Eingabe muss der Wert auf dem Intervall liegen.

## Textfelder

`btsUI.text.enhance(input)` gestaltet ein natives Text-, Passwort-, Such-, E-Mail-, Telefon- oder URL-Feld sowie mehrzeilige Eingaben (`textarea`). `btsUI.text.observe(container)` erfasst auch später hinzugefügte Felder und liefert eine Funktion zum Beenden der Beobachtung. Suchfelder innerhalb eines Library-Dropdowns gehören dem Dropdown. Das Attribut `rows` bestimmt die Ausgangshöhe mehrzeiliger Eingaben. Das native Eingabefeld behält Beschriftung, Auswahl und Formularverhalten. `readonly`, `disabled` und der Validierungszustand steuern die Darstellung.
Für eine kompakte Eingabe mit überlagerter Statuszeile erhält die Textarea `data-bts-ui-text-overlay`. Ein nachfolgendes Geschwisterelement mit `data-bts-ui-text-overlay-content` reserviert im sichtbaren Zustand Platz im Textfeld.

Mit `btsUI.native.checkbox(parent, {label, name, checked, disabled})` erzeugst du eine Checkbox mit anklickbarer Beschriftung. Die Funktion gibt das native Eingabefeld zurück. `checked` legt auch den Ausgangswert für einen Formular-Reset fest.

## Medienauswahl und Bereichslinks

`mediaGallery(parent, {label, variant})` gruppiert Medienkacheln. Die Variante `logo` zeigt transparente Bildbereiche auf einem Schachbrett. `mediaChoice(grid, {name, value, title, detail, status, checked, disabled})` liefert das native Radiofeld und den Vorschaucontainer. Der Aufrufer fügt das Bild oder Video ein und verwaltet Laden und Freigabe. Radiofelder derselben Auswahl erhalten denselben Namen.

`link(parent, {href, label})` erstellt einen nativen Link. Routing und Ereignisbehandlung liegen beim Aufrufer.

`dropTarget(node, {compact})` gestaltet ein Ablageziel. Während des Ziehens trägt der umgebende Bereich die Klasse `bts-drag-active`. Das Ziel kann gesperrt (`bts-drop-disabled`), verfügbar (`bts-drop-active`) oder direkt unter dem Zeiger (`bts-drop-hover`) sein. Ob eine Zuordnung fachlich erlaubt ist, entscheidet der Aufrufer.

## Zusammengesetzte Elemente

`menuItem` und `menuSeparator` füllen ein Menü mit Aktionen, Links und Trennern. `dialog.actions` gruppiert kontextbezogene Aktionen und Hauptaktionen im Dialogfuß. `handle` erstellt den beschrifteten Griff zum Verschieben oder Skalieren. Die Anwendung verwaltet Position und Größe.

`preview` kapselt Medien-, Geräte- und Logovorschauen. `setPreviewColors` übernimmt die vom Benutzer gewählten Logofarben. `person` und `setStatusTone` ordnen Namen und Dienstanzeigen einer Statusfarbe zu.

`segments(parent, {label, parts})` zeigt mehrere Anteile in einem Balken. Jeder Eintrag enthält `percent` und `tone`. Ein nativer Knopf mit `data-bts-ui="action-tile"` unterstützt die Varianten `step`, `heading` und `cell`. Für Tabellen stehen unter anderem die Varianten `matrix` und `games` mit eigener Darstellung auf kleinen Bildschirmen zur Verfügung.

Die Varianten `toggle-group` und `toggle-row` der Werkzeugleiste gruppieren einen Hauptschalter und zugehörige Teilaktionen. Die Knöpfe `master-toggle` und `compact-toggle` zeigen ihren Zustand über `aria-pressed`. Für Durchsagen zeigt die Buttonvariante `playback` den Stand aus `data-speech-state` mit einem zusätzlichen Statussymbol an.

Für Aktionen mit Pflichtbegründung liefert `await btsUI.dialog.reason({owner, title, message, confirmLabel, label, danger})` den getrimmten Text. Abbrechen, Escape und das Entfernen des auslösenden Elements liefern `null`. Der Dialog akzeptiert erst eine Eingabe mit sichtbarem Inhalt. `label` und `danger` sind optional.

`btsUI.dialog.centerPanel(panel, size)` zentriert ein bestehendes Overlay-Panel. Die optionale Größe `compact` eignet sich für kurze Formulare. Die Variante `group` von `btsUI.disclosure(parent, className, 'group')` erzeugt das Summary bereits mit einem Chevron. Dessen Beschriftung lässt sich mit `details.firstElementChild.append(label)` ergänzen.

Tabellen unterstützen `variant: 'ledger'` für Buchungszeilen mit `data-tone="warning"` oder `"success"` und `variant: 'expandable'` für Zeilenpaare mit `data-row="item"` und `"detail"`. In der mobilen Ansicht kennzeichnet `data-column` Auswahlfeld (`select`), Titel (`title`) und Aktionen (`actions`). Bei beiden Tabellenvarianten zeigt `data-mobile-label` die Spaltenüberschrift an, sobald die Tabelle auf die mobile Darstellung wechselt.

Für Dokumentansichten in einem bestehenden Overlay erzeugt `btsUI.dialog.documentPanel(overlay, {title, size, className, dismiss})` einen festen Kopf mit Schließen-Button und liefert den scrollbaren Inhaltscontainer. Die Größen `wide`, `large` und `workspace` unterstützen Belege, umfangreiche Formulare und Editoren. Beim Drucken entfällt der Kopf.

Die Toolbar-Variante `sticky-actions` hält Rückmeldung und Aktionen beim Scrollen am unteren Rand. Ein Hinweis mit `variant: 'action'` nimmt eine Beschriftung und einen Aktionsbutton auf. Für ein Bild als Button verwendet `btsUI.button.append` die Optionen `variant: 'image-inline'`, `icon: imageElement`, `iconOnly: true` und einen zugänglichen `label`-Text.

Responsive Tabellen zeigen mit `data-columns="3"` drei mobile Spalten. Eine Zelle mit `data-span="full"` belegt die ganze Zeile. `data-label` an einer Datenzelle liefert die mobile Spaltenbeschriftung. Die Klasse `bts-ui-task-list` gruppiert Auftragskacheln, deren Audioelement bei Live-Aktualisierungen erhalten bleiben kann.

In auswählbaren Gruppen erzeugt `toolbar(parent, '', 'selection-heading')` die Kopfzeile. `disclosureControl(header, content, {label, onToggle})` setzt den Pfeil vor die Auswahl, übernimmt den Anfangszustand aus `content.hidden` und meldet das Aufklappen über `onToggle(expanded)`. Mit `null` als Inhalt bleibt die Spalte bei Blatteinträgen frei.

Für Formulargruppen im Dialog bietet `field` die Variante `compact-row`. Sie ordnet Label und Eingabe nebeneinander und auf schmalen Bildschirmen untereinander an. Konstante Größen, Farben, Abstände und zustandsabhängige Darstellung gehören in das Library-Stylesheet. Verwende dafür Varianten, native Zustände oder Datenattribute. Inline-CSS bleibt auf Werte beschränkt, die erst zur Laufzeit gemessen oder frei gewählt werden.
