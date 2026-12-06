# Bestandsaufnahme für die UI Library im Adminbereich

Die Tabelle beschreibt die Komponentenfamilien und ihre fachlichen Anforderungen. Für alle aufgeführten Familien gibt es eine Implementierung und Beispiele unter **Einstellungen → Debug → Komponentenkatalog**. Über den gelben Debug-Schalter lässt sich die Verwendung in der jeweiligen Ansicht prüfen. Zusätzliche Katalogabschnitte zeigen Menüs, Bereichsnavigation, Icons und native Formularfelder.

| Kennung | Element und gemeinsame Funktion | Beispiele im Bestand | Umfang für die Library |
| --- | --- | --- | --- |
| UI 01 | **Ein/Aus-Schalter** für boolesche Einstellungen | [Komponente](../../../static/ui-library/components/switch.js), [gemeinsames CSS](../../../static/ui-library/ui-library.css), [Einstellungshelfer](../../../static/js/settings_workspace.js), [Felder](../../../static/js/location_settings.js) | **Umgesetzt.** Nativer Checkbox-Schalter mit `role="switch"`; an, aus, deaktiviert und übergeordnet pausiert. Katalog mit sechs Beispielen; gelbe Markierung in Debug und Katalog. |
| UI 02 | **Aktionsknopf und Symbolknopf** zum Auslösen einer Aktion | [Komponente](../../../static/ui-library/components/button.js), [gemeinsames CSS](../../../static/ui-library/ui-library.css) | **Umgesetzt.** Katalogbeispiele für Text, Symbol, kompakte Nebenaktion, Hauptaktion und gesperrte Aktion. Einstellungen, Geräte, Leitstand, Anmeldung, Buchhaltung, Urkunden und Sprachplanung verwenden die gemeinsame Button-Darstellung. Der Katalog zeigt auch Reiter, Auswahl- und Schrittbuttons, Warnungen und destruktive Aktionen. |
| UI 03 | **Formularfeld mit Beschriftung** für Eingabe und Auswahl | [gemeinsamer Einstellungshelfer](../../../static/js/settings_workspace.js#L20), [Gerätefelder](../../../static/js/devices_workspace.js#L48), [Punktsystem-Zeilen](../../../static/css/scoring_settings.css#L16), [Profilfelder](../../../static/css/display_settings.css#L72) | **Textfelder umgesetzt.** Native Texteingaben, Suchfelder und mehrzeilige Eingaben verwenden die [Textfeld-Komponente](../../../static/ui-library/components/text.js). Kompakte und zweispaltige Anordnung als Varianten; eindeutige IDs und `aria-describedby`. |
| UI 04 | **Zahlenfeld mit Pfeiltasten** für numerische Werte | [Komponente](../../../static/ui-library/components/number.js), [gemeinsames CSS](../../../static/ui-library/ui-library.css), [BTS-Anbindung](../../../static/js/number_input.js) | **Umgesetzt.** Ganzzahl- und Dezimalschritte, native Grenzen und Tastaturbedienung. Im Katalog sind beide Varianten bedienbar. |
| UI 05 | **Zeitdauerfeld** für Minuten und Sekunden | [Komponente](../../../static/ui-library/components/duration.js), [gemeinsames CSS](../../../static/ui-library/ui-library.css), [BTS-Anbindung](../../../static/js/duration_input.js) | **Umgesetzt.** Segmentweise Bedienung, Sekundenbruchteile, Einheitenumrechnung und optionale leere oder negative Werte. Der Katalog zeigt Mindestabstand, Durchsagenpause und Zeitversatz. |
| UI 06 | **Badge und Statusanzeige** für kurze Kennzeichnung oder Anzahl | [allgemeines Badge](../../../static/css/leitstand.css#L23), [Karten-Badge](../../../static/css/leitstand.css#L824), [BTP und Ticker](../../../static/css/leitstand.css#L847), [Geräteanzahl](../../../static/css/devices_workspace.css#L14) | Neutrale Zählmarke und beschriftete Zustände für Erfolg, Warnung, Fehler und laufenden Vorgang. Die Zuordnung fachlicher Zustände zu Varianten bleibt beim jeweiligen Bereich. |
| UI 07 | **Inhaltskarte** zum Gruppieren von Überschrift, Beschreibung und Inhalt | [Einstellungshelfer](../../../static/js/settings_workspace.js#L12), [Gerätekarten](../../../static/js/devices_workspace.js#L55), [Turnierleitung](../../../static/js/cleitstand.js#L2980), [Buchhaltung](../../../static/js/ctournament.js#L16487) | Gemeinsamer Rahmen mit Kopf, optionalem Badge, Aktionen und Inhalt. Kompakte Karten und normale Inhaltskarten als explizite Varianten; Verschieben und Größenanpassung der Turnierleitung bleiben beim Leitstand. |
| UI 08 | **Hinweis und Aktionsrückmeldung** zum Erklären eines Zustands oder Ergebnisses | [Ticker-Hinweis und Ergebnis](../../../static/css/leitstand.css#L855), [Wartungsrückmeldung](../../../static/js/maintenance_settings.js#L31), [Fehler mit Wiederholen](../../../static/js/location_settings.js#L27), [Geräterückmeldungen](../../../static/js/devices_workspace.js#L86) | Information, Warnung, Fehler, Erfolg und laufender Vorgang; optionaler Aktionsknopf. Passende Verwendung von `role="status"` und `role="alert"`; fachliche Texte und Wiederholungsaktionen liefert der Aufrufer. |
| UI 09 | **Leerer Inhalt und Ladezustand** zur Orientierung ohne verfügbare Daten | [Profile](../../../static/js/display_settings.js#L50), [Werbung](../../../static/js/advertisement_settings.js#L78), [Geräte](../../../static/css/devices_workspace.css#L67), [Sprachvorbereitung](../../../static/js/speech_workspace.js#L41), [Urkundenauswahl](../../../static/js/certificate_selection.js#L76) | „Noch keine Daten“, „Keine Treffer“, „Wird geladen“ und „Laden fehlgeschlagen“ unterscheiden; optionaler Knopf zum Anlegen oder erneuten Laden. |
| UI 10 | **Reiter** zum Wechseln zusammengehöriger Inhaltsbereiche | [Profile](../../../static/js/display_settings.js#L28), [Geräte](../../../static/js/devices_workspace.js#L83), [Sprachsystem](../../../static/js/speech_workspace.js#L31), [Spiel-Dialog](../../../static/js/cleitstand.js#L2788), [Buchhaltung](../../../static/js/ctournament.js#L16455) | Gemeinsames Aussehen sowie `tablist`, `tab`, `tabpanel`, Auswahlzustand und Tastaturbedienung. Routenwechsel und lokale Inhaltswechsel bleiben unterschiedliche Anschlussmöglichkeiten. |
| UI 11 | **Such- und Filterleiste** zum Eingrenzen einer Liste | [Turnierleitung](../../../static/js/cleitstand.js#L3140), [Geräte](../../../static/js/devices_workspace.js#L99), [Urkunden](../../../static/js/certificate_selection.js#L52), [Anmeldung](../../../static/js/ctournament.js#L16835) | Gemeinsame Anordnung aus Suchfeld, Auswahlfiltern, Trefferzahl und Aktionen; responsiver Umbruch. Filterregeln, Verzögerung der Suche und Datenzugriff bleiben außerhalb der Library. |
| UI 12 | **Dialograhmen** für modale Aufgaben | [gemeinsame CSS-Basis](../../../static/css/leitstand.css#L743), [Logoauswahl](../../../static/js/logo_picker.js#L13), [Werbeauswahl](../../../static/js/advertisement_picker.js#L13), [Punktsystem-Dialog](../../../static/css/scoring_settings.css#L1), [Zahlungsdialog](../../../static/js/ctournament.js#L12104) | Titel, Schließen, Inhalt mit Scrollbereich, Fußbereich und Größenvarianten. Öffnen, Escape, Fokus und Rückgabe des Fokus zentral behandeln. Die Migration älterer `.dialog_bg`-Dialoge separat prüfen. |
| UI 13 | **Dialogaktionen und Bestätigung** für Speichern, Verwerfen und bestätigungspflichtige Aktionen | [vorhandener Lebenszyklus und Bestätigung](../../../static/js/dialog_actions.js), [Aktionsgestaltung](../../../static/css/leitstand.css#L476), [Wartung](../../../static/js/maintenance_settings.js#L64), [Logo-Fußbereich](../../../static/js/logo_picker.js#L21), [Werbe-Fußbereich](../../../static/js/advertisement_picker.js#L21) | `btsDialogActions` übernehmen. Geänderte Eingaben, Speichervorgang und Verwerfen erhalten; Knöpfe und Fußbereich aus gemeinsamen Komponenten zusammensetzen. Bestätigung mit optionaler Texteingabe als dokumentierte Variante. |
| UI 14 | **Auswahl mit aufklappbarer Liste** für einen Wert aus vorhandenen Optionen | [Auswahl ohne Texteingabe](../../../static/js/choice_picker.js#L10), [durchsuchbare Personenauswahl](../../../static/js/official_picker.js), [parallele Stile](../../../static/css/leitstand.css#L409) | Vorhandene Picker übernehmen; gemeinsame Gestaltung von Auslöser, Liste, Fokus, Auswahl und Fehlern. Durchsuchbare und reine Auswahl als getrennte Verhaltensvarianten erhalten. Personenverfügbarkeit und Hallengruppierung bleiben fachlich. |
| UI 15 | **Tabellenrahmen** zur Darstellung strukturierter Daten | [Gerätetabelle](../../../static/js/devices_workspace.js#L61), [Felder](../../../static/js/location_settings.js#L41), [Punktsystem-Zuordnungen](../../../static/js/scoring_settings.js), [Buchhaltung](../../../static/css/leitstand.css#L1462) | Gemeinsame Grundlage für Kopf, Zeilentrenner, Scrollbereich, leeren Zustand und Zeilenaktionen. Spalten, Sortierung und Aktualisierungslogik bleiben in der jeweiligen Ansicht. |

## Dropdowns in der Turnierleitung und im übrigen Adminbereich (UI 14)

| Verwendung | Was die gemeinsame Komponente unterstützen muss |
| --- | --- |
| Spielstatus und Feld im Spieldialog | Auswahl ohne Texteingabe, Statussymbol oder Feldnummer, Gruppierung nach Halle und gesperrte Optionen. Die Seite liefert die zum Spiel passenden Optionen. [Spieldialog](../../../static/js/cmatch.js#L5386), [Leitstand](../../../static/js/cleitstand.js#L2432) |
| Schiedsrichter und Aufschlagrichter | Durchsuchbare, gruppierte Liste. Belegung, Feld und laufende Pausenzeit müssen auch bei geöffneter Liste aktualisierbar sein. Beim Wechsel der Rolle muss die Auswahl die aktuelle Besetzung berücksichtigen. [Personenauswahl](../../../static/js/official_picker.js), [Leitstand](../../../static/js/cleitstand.js#L2423) |
| Tabletbedienung, Warteliste und Ersatzpersonen | Beim Öffnen sind aktuelle Besetzung, Wartelisteneinträge und Freigabeaktionen verfügbar. Die Namenssuche ergänzt ab zwei Zeichen passende Personen. Treffer können Statussymbole und einen anderen Text für die übernommene Auswahl haben. Je nach Eingabe werden Zuordnungs-ID, Personen-ID oder frei eingegebener Ersatzname benötigt. [Tabletbedienung im Spiel](../../../static/js/cmatch.js#L5646), [Ersatzpersonen](../../../static/js/ctabletoperator.js) |
| Einstellungen und weitere Formulare | Einfache Wertelisten wie Sprache und Rotation, gruppierte Navigation, Farbmuster bei der Hallenkennfarbe. Bestehende Formulare und Änderungsereignisse müssen weiter funktionieren. [Einstellungsnavigation](../../../static/js/settings_workspace.js), [Kennfarbe](../../../static/js/location_settings.js), [Turnierformulare](../../../static/js/ctournament.js) |
| Buchhaltung und Kasse | Suchbare Kundenliste und optionales Anlegen mit dem eingegebenen Suchtext. [Kasse](../../../static/js/accounting_checkout.js), [gemeinsam verwendeter Such-Picker](../../../static/js/official_picker.js) |

Die öffentliche Klasse `btsUI.Dropdown` erweitert ein vorhandenes Select oder Textfeld. Die Fachseite liefert die Optionen und kann sie beim Öffnen oder bei geänderten Turnierdaten aktualisieren. Die Suche unterstützt Gruppen, Rollen-Icons, eigene Auswahltexte und das Anlegen über einen Rückruf. Die Tabletbedienung verwendet Freitext, Personensuche ab zwei Zeichen und Freigabeaktionen. [Komponente](../../../static/ui-library/components/dropdown.js), [Schnittstelle](../../../static/ui-library/README.md)

Die Library steuert Fokus, Tastaturbedienung und Positionierung. Auslöser, Suchfeld, Liste und gelbe Markierung werden gemeinsam gestaltet. Im Katalog sind die gruppierte Bereichsauswahl, Teilnehmer-Regel, Spielstatus, Schiedsrichtersuche und Tabletbedienung bedienbar. [Gemeinsames CSS](../../../static/ui-library/ui-library.css)

Zwei verwandte Fälle im Leitstand haben ein anderes Ergebnis. „Ansichten“ öffnet Links und „Werkzeuge“ bietet Befehle an. Bei der freien Durchsage fügt die Vorschlagsliste Text an der Cursorposition ein. Die Listenpositionierung und Tastaturführung lassen sich intern wiederverwenden, während Navigation und Textbearbeitung ihre eigene Bedienung behalten. [Leitstand-Menüs](../../../static/js/cleitstand.js#L3095), [Durchsageneditor](../../../static/js/announcement_editor.js)

**Umgesetzt:** Spielstatus und Schiedsrichterauswahl im selben Spieldialog. Die gemeinsamen Aufrufer verwenden die Klasse auch für Feld, Aufschlagrichter, Hallenkennfarbe und Kunden. Damit lassen sich einfache Auswahl, Textsuche und Live-Aktualisierung am selben Ort prüfen. Tabletzuordnung, Ersatzpersonensuche und Wartelistenformular verwenden denselben Freitextmodus. Einfache Auswahlfelder in den Einstellungszeilen verwenden die Textvariante ohne Symbol, darunter Teilnehmer-Regel, Rotation, Sprache und Zeitzone. Die mobile Bereichsauswahl verwendet dieselbe Variante mit Gruppenüberschriften.

## Einsatz in den Ansichten

Einstellungen, Geräteverwaltung, Kasse und Leitstand nutzen dieselbe Kartenkomponente. Die Turnierleitung liefert Anordnung und gespeicherte Größe der Kacheln. „Ansichten“, „Werkzeuge“ und Urkundenaktionen verwenden die Menükomponente. Profile, Geräte, Urkunden, Buchhaltung, Sprachsystem und Spieldialog verwenden gemeinsame Reiter. Logo- und Werbeauswahl nutzen denselben Dialograhmen. Die gemeinsame Bestätigung unterstützt auch die Eingabe eines Kontrollworts.

Die Spieltabelle verwendet den Tabellenrahmen für Spielpläne, gemeinsame Timer und Satzanzeigen. Die Akkuanzeige bietet 50 und 100 Pixel breite Varianten. Zahlungs-, Beleg- und Spieldialoge verwenden die gemeinsame Dialogfläche. Für Tabellenzellen, Drag-and-drop-Zustände, die Vorschauen von Geräteprofilen und Teile der Dokumentgestaltung bestehen weiterhin eigene Darstellungsregeln. Die Beispiele in der Tabelle sind Fundstellen, keine vollständige Abnahme aller Ansichten.

## Modulstruktur

Die Library ist ein eigener, kopierbarer Ordner ohne Abhängigkeit von BTS oder einem UI-Framework. Ihre [Dokumentation](../../../static/ui-library/README.md) beschreibt Einbindung und Schnittstelle:

| Datei | Aufgabe |
| --- | --- |
| `static/ui-library/ui-library.js` | Öffentlicher Einstieg `btsUI` mit Komponenten und gelber Markierung. |
| `static/ui-library/components/switch.js` | Erstellen und Erweitern nativer Ein/Aus-Schalter. |
| `static/ui-library/ui-library.css` | Gemeinsame Komponentendarstellung und Zustände einschließlich der gelben Markierung. |
| `static/ui-library/README.md` | Schnittstelle und Einbindung in anderen Projekten. |
| `static/js/ui_catalog.js` | BTS-Anbindung mit Katalogbeispielen und Debug-Karte. |
| `static/js/admin_ui.js` | Lokale Speicherung der Markierung und Übernahme neuer nativer Eingaben. |
| `static/css/ui_catalog.css` | Layout der Katalogseite im Adminbereich. |

Neue Klassen erhalten einen eindeutigen Präfix wie `bts-ui-`. Bereichsdateien behalten die Anordnung und fachlichen Besonderheiten ihrer Seiten. Bei jeder Umstellung werden die ersetzten Regeln entfernt, damit pro Variante eine gemeinsame Definition gilt. Vorhandene Helfer können während der Migration an die Library delegieren.

## Katalog unter Einstellungen und Debug

Unter **Einstellungen → Debug-Einstellungen** enthält die Karte **UI Library** den Link **Komponentenkatalog öffnen**. Die eigene Route `/admin/t/:key/ui-library` ist direkt aufrufbar und führt zurück zu Debug.

Für jede umgesetzte Komponente zeigt der Katalog:

- Namen, Funktion und bereits umgestellte Verwendungsstellen;
- ein bedienbares Beispiel sowie die verfügbaren Varianten und Zustände;
- Beispiele für Fokus, deaktivierte Bedienung, laufende Vorgänge und Fehler, soweit diese zur Komponente gehören.

Die Beispiele werden aus der Library erzeugt. Beispieldaten und Aktionen bleiben lokal im Katalog, damit etwa ein Bestätigungsdialog oder ein Speichern-Knopf ausprobiert werden kann, ohne Turnierdaten zu ändern. Noch nicht umgesetzte Familien bleiben in der Bestandsaufnahme; sie erscheinen nicht als fertige Katalogkomponenten.

## Gelbe Markierung der Library Elemente

Der Schalter **Library-Elemente gelb markieren** ist in der Debug-Karte und im Katalog verfügbar. Beide bedienen dieselbe Einstellung. Sie ist zunächst aus, wird lokal im Browser gespeichert und bleibt beim Seitenwechsel und Neuladen erhalten. Sie benötigt keine Turniereinstellung und keinen Serveraufruf. Bei gesperrtem Browserspeicher funktioniert sie für die geöffnete Seite weiter.

Jede tatsächlich übernommene Komponente erhält durch die Library eine Kennzeichnung wie `data-bts-ui="button"` oder `data-bts-ui="switch"`. Der Schalter aktiviert die gelbe Hintergrunddarstellung ausschließlich für diese gekennzeichneten Komponenten. Eine bestehende Klasse wie `.btn` oder `.settings-card` genügt dafür nicht: Ihre bisherigen Verwendungen sind noch kein Nachweis einer Umstellung.

Die Markierung muss folgende Fälle abdecken:

- Bereits sichtbare und später erzeugte Komponenten werden sofort beziehungsweise automatisch gelb. Auch Dialoge und Auswahllisten, die direkt unter `document.body` liegen, gehören dazu. Ein Attribut am Dokument und zentrale CSS-Regeln vermeiden ein wiederholtes Durchsuchen und Umbauen der UI.
- Bei verschachtelten Komponenten kennzeichnet eine übernommene Karte nur ihre eigenen Flächen. Ihre alten Kinder werden dadurch nicht automatisch als umgestellt gewertet. Eine zusätzliche Kontur an tatsächlich übernommenen Wurzeln macht die Zuordnung auch bei transparenten Kindern erkennbar.
- Schrift und Icons bleiben auf Gelb lesbar. Fokus, Schalterstellung, deaktivierte Zustände und Warnsymbole bleiben erkennbar. Beim Ausschalten kehren die normalen Hintergründe vollständig zurück; Abmessungen und Bedienung ändern sich nicht.
- Die Markierung gilt für die Adminoberfläche und den Katalog; Druckausgaben und öffentliche Anzeigen behalten ihre reguläre Gestaltung. Eingebettete Adminansichten mit eigenem Dokument benötigen eine eigene Anbindung, sobald dort Komponenten übernommen werden.

## Reihenfolge der einzelnen Umstellungen

1. **Fundament und Schalter, umgesetzt:** Eigenständiges Modul, gemeinsames CSS, Kennzeichnung, lokale gelbe Markierung, Debug-Einstieg und Katalog mit Schalterbeispielen. Einstellungen einschließlich Ablaufgrenzen, Feldtabelle und Punktsystem-Dialoge sind übernommen.
2. **Knöpfe und Icons:** Weitere Verwendungsstellen schrittweise auf die vorhandenen Library-Buttons umstellen. Die Seiten ordnen ihre Container an. Alle sichtbaren Eigenschaften der Buttons werden in der Library gepflegt.
3. **Formularfelder, Zahlen und Zeitdauern:** Vorhandene Helfer unter der gemeinsamen Schnittstelle weiterverwenden und ihre Darstellung zentralisieren.
4. **Badges, Hinweise und leere Zustände:** Gemeinsame Zustände und Rückmeldungen vereinheitlichen.
5. **Karten, Reiter und Filterleisten:** Die übergreifenden Strukturen übernehmen, nachdem ihre enthaltenen Grundelemente verfügbar sind.
6. **Dialoge, Dialogaktionen, Picker und Tabellenrahmen:** Komplexere Bedienabläufe jeweils getrennt umstellen und die bestehenden Prüfungen dafür verwenden.

Für jedes einzelne Element gehören Umsetzung, ein echtes Verwendungsbeispiel im Adminbereich, Katalogbeispiele und gelbe Markierung zusammen. Erst danach wird sein Status auf **umgesetzt** gesetzt. Weitere Verwendungsstellen derselben Familie werden separat nachgehalten, damit eine erste Übernahme nicht als vollständige Migration erscheint.

## Prüfung je Umsetzung

Die Prüfung umfasst die betroffene Adminansicht, die Katalogbeispiele und den Markierungsschalter mit Seitenwechsel, Neuladen und nachträglich geöffnetem Dialog. Dazu kommen Tastaturbedienung, Beschriftungen, Fokus und eine schmale Bildschirmbreite sowie die fachlichen Zustände der jeweiligen Komponente.

Die [Library-Prüfung](umsetzung/ui-library-check.js) prüft Integration, Katalog, Markierung und das eigenständige Modul in einem separaten Dokument. Die bestehenden Browserprüfungen [Debug-Einstellungen](umsetzung/settings-debug-check.js) und [Punktsystem-Dialog](umsetzung/settings-scoring-dialog-check.js) prüfen weiterhin die fachliche Bedienung. Die Debug-Prüfung unterscheidet die acht bestehenden Turnierschalter von der neuen lokalen UI-Einstellung.

## Aktueller Prüfstand

`npm run test:admin-ui-inventory` öffnet Turnierleitung, Turnierliste, Einstellungen, Geräte, Anmeldung und Hauptfeld-Kontrolle, Buchhaltung, Urkunden, Nationen- und Offiziellenstatistik, Sprachsystem, den eigenständigen Sprachplan und die Diagnoseansicht. Sie wartet auf die jeweilige Ansicht und schlägt bei verbliebenen nativen Bedienelementen außerhalb der Library fehl. Sie erfasst Knöpfe, Links, Formulareingaben, aufklappbare Bereiche, Feldgruppen, Tabellen und Reiterleisten im gerenderten Dokument. Eigene Funktionsprüfungen öffnen dynamische Dialoge, prüfen Tastatur und Fokus und vergleichen die Darstellung mit dem Katalog.

Die Debug-Prüfung bestätigt auch die zugänglichen Informationsknöpfe nach der Rückkehr zur Turnierleitung. Der Komponentenkatalog enthält außerdem Medienauswahl, Vorschau, Ziehgriffe und Ablageziele, Akku-, Zeit- und Satzanzeigen sowie Aktionskacheln und segmentierte Fortschrittsanzeigen. Bei der Geräteprofil-Vorschau gestaltet die Library den Rahmen. Das eingebettete Gerät rendert seine produktive Anzeige selbst.
