# Checkliste der BTS-Adminseiten

Stand 9. Dezember 2026. Geprüft werden die Verwendung der UI-Library, lokale CSS-Regeln für gemeinsame Bedienelemente und vermeidbare Inline-Styles. Ein Haken auf Seitenebene kennzeichnet eine im geprüften Umfang fertige Seite. Bei offenen Seiten steht der Befund direkt am Eintrag. Eingerückte Haken dokumentieren fertige Teilarbeiten.

**Prüfstand: 51 von 51 Einträgen geprüft, 51 abgehakt, 0 offen.** Der Browservergleich umfasste 390 und 1.440 Pixel Breite, jeweils mit aktivem und vorübergehend deaktiviertem Seiten-CSS. Er erfasste sichtbare Steuerelemente, Inline-Styles und berechnete CSS-Eigenschaften. Die Befunde berücksichtigen zusätzlich die zugehörigen Renderer und Stylesheets. Berechnete Größen und konfigurierbare Vorschaufarben sind zulässige Laufzeitwerte.

Pfade ohne führenden Schrägstrich beziehen sich auf `/admin/t/<turnier>/`. Mehrere Reiter können dieselbe URL verwenden.

## Einstieg und Turnierleitung

- [x] Admin-Einstieg `/admin/` und Turnierauswahl `/admin/t/` · Bei einem Turnier gelten die Befunde der Turnierleitung. Turnierauswahl und Anlageformular verwenden Library-Karten und Formularfelder. Bei beiden Bildschirmbreiten waren keine Inline-Styles sichtbar.
- [x] Turnierleitung · Hauptansicht unter `/admin/t/<turnier>/`. Die festen Spaltenbreiten und Ausrichtungen kommen aus dem Stylesheet der Library. Laufzeitwerte steuern Spielzeit, Füllstand und die konfigurierbare Aufteilung.
  - [x] Aufrufstatus · Statuszusammenfassung, Feldgruppen und Regelprüfungen umgestellt. Aufklappzustand bei Live-Änderungen geprüft.
- [x] Spiel öffnen und bearbeiten · eigener Dialog mit Direktaufruf `m/<spiel>/edit`. Dialogkopf, Statusanzeige und Aktionsleiste verwenden die Library. Der Browsertest für den Spieldialog bestand alle 406 Prüfungen.
  - [x] Spielprotokoll · Lade-, Fehler- und Leerzustand auf die Library umgestellt.
- [x] Spielbericht eines Spiels · `m/<spiel>/scoresheet`. Die schwebende und die eingebettete Aktionsleiste verwenden die Library. Direktaufruf sowie Einbettung im Spieldialog geprüft.
- [x] Alle Spielberichte · `allscoresheets`. Im Browser einen Spielbericht als PDF gerendert, als ZIP erzeugt und die Abschlussmeldung nach der Downloadübergabe geprüft.
- [x] Nationenstatistik · `nationstats`. Die Spielertabelle blieb bei beiden Prüfbreiten stabil. Die Offiziellentabelle verwendet denselben Renderer. Flaggenaktion und Länderdialog stammen aus der Library.
- [x] Statistik der technischen Offiziellen · `to_stats`. Die vorhandene Statistikansicht verwendet die Library und blieb bei beiden Prüfbreiten stabil.

## Anmeldung

- [x] Anmeldungskontrolle · Hauptnavigation **Anmeldung**, Direktaufruf `registration_control`. Spaltenbreiten, Tabellenrahmen und Kommentar-Eingabe werden zentral gestaltet. Statuswechsel, Kommentare und Paarungen im Browser geprüft.
  - [x] BTP-Importdialog bei 390 und 1.440 Pixeln mit und ohne Seiten-CSS verglichen.
  - [x] Bisherige Überarbeitung von Spielertabelle, Statusauswahl, Aufrufbuttons und Kommentarkacheln.
- [x] Anmeldungsansicht für das Tablet · bestehender Admin-Direktaufruf `registration_check`. Die Anwesenheitsaktionen verwenden die gemeinsame Tabletvariante mit den bisherigen Symbolen und Abmessungen. Die Browserprüfung deckt den BUP-Anmeldeablauf ab.

## Buchhaltung

Alle sechs Reiter liegen unter `accounting`.

- [x] Übersicht. Die Kennzahlenkacheln verwenden die gemeinsame Darstellung für Zahlenwerte. Die Buchhaltungsübersicht wurde im Browser geprüft.
  - [x] Postenliste mit PDF-/CSV-Aktionen und responsiver Tabelle.
- [x] Einnahmen. Die Kontenhierarchie verwendet die Library-Tabelle mit Baumlinien und Einrückungen für Desktop und Mobilgeräte. Kontenfilter und Buchung im Browser geprüft.
  - [x] Postenauswahl für Zahlung, Rechnung und Quittung. Gemeinsame Aufklappsteuerung und Auswahlzeilen.
- [x] Ausgaben. Buchungen verwenden die gemeinsame Eintragsdarstellung. Erfassung, Erstattung und Storno im Browser geprüft.
- [x] Barkasse. Private Einlagen und Rückzahlungen verwenden dieselbe Eintragsdarstellung wie Ausgaben. Der Browsertest deckt Einlagen und Bargeldbewegungen ab.
- [x] Artikel. Artikelverwaltung verwendet die Library-Karte mit zentral gestaltetem Kopf. Der Buchhaltungs-Browsertest prüft die Ansicht auch bei schmaler Breite.
- [x] Layout. Briefpapierkarte, Rechnungsoptionen und Speichern-Aktion verwenden die Library. Formular und Layoutdialog bei schmaler Breite geprüft.
- [x] Gemeinsamer Kassiervorgang als Dialog · Betragseingabe, Rückgeld, Bargeldübergabe und Abbruch geprüft.
- [x] PDF-Anzeige für Belege · `/admin/pdf-viewer/<dateiname>`. Dokumentleiste und Download-Link verwenden die Library. Die PDF-Übergabe per BroadcastChannel aktiviert den zuvor gesperrten Download. Bei beiden Prüfbreiten geprüft.

## Urkunden

Alle drei Reiter liegen unter `certificates`. Der frühere Pfad `certificate_export` öffnet dieselbe Ansicht.

- [x] Disziplinen. Kartenkopf, Filterfelder und Auswahlhinweis verwenden die Library. Exportauswahl und Platzierungsänderungen im Browser geprüft.
  - [x] Exportfelder, Doppel-Option und Tabelle für Disziplintexte.
- [x] Altersklassen zuordnen. Such- und Disziplinfilter verwenden gemeinsame beschriftete Felder. Zuordnung, Filterung und Speichern im Browser geprüft.
- [x] Urkunde gestalten. Inspektorüberschriften, Erklärungen und Dateihinweise verwenden gemeinsame Stile. Bearbeitungs- und Vorschaufunktionen im Browser geprüft.

## Sprachsystem

Die fünf Hauptreiter bilden einen gemeinsamen Arbeitsbereich. Für alle fünf ist die bisherige optische Überarbeitung erfolgt. Die Reiter wurden einzeln geöffnet. Das eingebettete Planungsdokument wurde zusätzlich eigenständig geprüft.

- [x] Vorbereitung · `speech-planning/`. Karten, Statusanzeigen und Aktionen verwenden die Library. Die Planübersicht wurde bei beiden Bildschirmbreiten geprüft.
- [x] Zustandsdiagramm · `speech-planning/diagram`. Werkzeugleiste und aufklappbare Ablaufspur verwenden die Library. Das Diagramm behält sein fachliches Layout.
- [x] Spiele · `speech-planning/games`. Filter, Bereitschaftstabelle und aufklappbarer Hinweis wurden bei beiden Bildschirmbreiten geprüft.
- [x] Aufnahmen & Wiedergabe · `speech-planning/playback`. Warteschlangenliste, aktiver Eintrag und Wiedergabestatus verwenden gemeinsame Darstellungen. Mobil- und Desktopansicht geprüft.
- [x] Aussprache · `speech-planning/pronunciation`. Das Ersetzungsformular nutzt das responsive Formularraster der Library. Anlegen und Aktualisieren im Browser geprüft.
- [x] Eigenständige Planungsansicht · `speech-planning/plan/`, auch als eingebettete Ansicht verwendet. Gemeinsame Bedienelemente verwenden die Library, das Diagrammlayout liegt in einem eigenen Stylesheet. Alle drei Ansichten wurden im Browser geöffnet.

## Geräte & Logs

- [x] Geräte · `devices`. Fehlermeldungen, Verbindungszustände der Tabellenzeilen und Aktionsmeldungen verwenden Library-Stile. Gerätedaten und Filterwechsel im Browser geprüft.
  - [x] Neuladeaufträge und Aktionen für Feldzuweisungen bearbeitet.
- [x] Logs · `devices/logs`. Fehler- und Statusmeldungen sowie Logeinträge verwenden Library-Komponenten. Filtern, Aufklappen und Live-Aktualisierung wurden im Browser geprüft.
  - [x] Aktionen und Ein-/Aus-Schalter für das Detailprotokoll bearbeitet.
- [x] Separate Diagnose → Logs · `/admin/diagnostics/`, auch über `/static/diagnostics.html` erreichbar. Diagnosepanel, Status und aufklappbare Protokolleinträge verwenden die Library. Mit einer empfangenen Beispielmeldung bei beiden Prüfbreiten verglichen.
- [x] Separate Diagnose → Geräte & Seiten · `/admin/diagnostics/?tab=devices`. Diagnosepanel, Hinweise, Gerätetabelle und Aktionen verwenden die Library. Mit verbundenem Testgerät und leerer Auftragsliste bei beiden Prüfbreiten verglichen.
  - [x] Gerätetabelle, mobile Spaltenbeschriftungen, Aktionsleiste und Neuladeaufträge. Die Tabelle wurde bei 390 und 1.366 Pixeln mit und ohne Seiten-CSS verglichen.

## Einstellungen

- [x] Allgemein · `edit`. Turnierdaten, Sprachauswahl und beide Schalter verwenden die gemeinsamen Komponenten. Keine Inline-Styles im Formular.
- [x] BTP-Verbindung · `edit/btp`. Der letzte Synchronisationszeitpunkt verwendet eine mit dem Abrufbutton verknüpfte Library-Statusmeldung. Verbindungszustände im Browser geprüft.
- [x] Spielorte & Felder · `edit/locations`. Die Gruppenüberschriften, Zähler und Hinweise der Feldliste verwenden die Library. Live-Änderungen und mobile Feldliste im Browser geprüft.
- [x] Punktsysteme (Zählweisen) · `edit/scoring`. Übersicht und Bearbeitungsdialog auf Inline-Styles geprüft. Die Eingabefelder wurden bei 320, 390 und 950 Pixeln mit und ohne Seiten-CSS verglichen.
- [x] Ablauf · `edit/flow`. Abhängigkeiten und Zustände der Automatik wurden im Browser geprüft. Die gemeinsame Statusansicht ist über die verknüpften Fachreiter erreichbar.
- [x] Aufrufe · `edit/calls`, einschließlich Vorbereitung und Aufruf auf freie Felder. Automatikstatus, Regelüberschriften und Abhängigkeitshinweise verwenden die Library. Beide Feldgruppen und ihre Zustandswechsel wurden geprüft.
- [x] Tabletbedienung & Offizielle · `edit/officials`. Gemeinsame Statusanzeige, Zwischenüberschriften und Regelhinweise. Auswahlmodi und pausierte Automatik im Browser geprüft.
- [x] Sprache & Durchsagen · `edit/speech`, einschließlich Sprachserver und Sprachhelfer. Gestapelte Einstellungsfelder, Verbindungsrückmeldungen und Sprachhelfer-Hinweise verwenden Library-Stile. Sprachkonfiguration und Live-Status im Browser geprüft.
- [x] Oberflächen & Profile → Anzeigen · `edit/devices`. Profildarstellung und Hilfemeldung verwenden die gemeinsamen Komponenten. Profilauswahl und Vorschauen im Browser geprüft.
- [x] Oberflächen & Profile → Bedienoberflächen · ebenfalls `edit/devices`. Bedienprofile verwenden dieselbe Medienzeile und Aktionsgruppe wie Anzeigeprofile. Der Profilwechsel wurde im Browser geprüft.
- [x] Einzelnes Geräte- oder Anzeigeprofil bearbeiten · `edit/s/<profil>`. Tablet- und Anzeigevorschau verwenden denselben zentral gestalteten Geräterahmen. Profilvorschauen im Browser geprüft.
- [x] Spielübersichts-Einstellungen · separater Direktaufruf `edit/upcoming` für die bisherigen Web-Anzeigen und die Selbstanmeldung. Überschrift, Erklärung, Link sowie Zahlen- und Zeitfelder stehen in einer gemeinsamen Einstellungskarte. Bei beiden Prüfbreiten geöffnet.
- [x] Werbung · `edit/advertisements`. Upload- und Auswahlhinweise sowie aufklappbare Fehlerdetails verwenden die Library. Mediensammlung und Fehlerfälle im Browser geprüft.
- [x] Ticker · `edit/ticker`. Der Pausenhinweis verwendet die Library-Meldung. Ein- und Ausschalten sowie Live-Aktualisierung im Browser geprüft.
- [x] Wartung · `edit/maintenance`. Die Verbindungsanzeige verwendet die gemeinsame Aktionsmeldung mit zustandsabhängigem Farbton. Bestätigungsdialoge und Verbindungswechsel im Browser geprüft.
- [x] Debug-Einstellungen · `edit/debug`. Uhrstatus, erläuternde Hinweise und die scrollbare Ergebnisliste verwenden die gemeinsamen Komponenten. Debugsteuerung im Browser geprüft.
  - [x] Zufallsergebnisse · Verbindungswarnung, Lade-, Erfolgs- und Fehlerhinweise umgestellt.
- [x] UI-Komponentenkatalog · `ui-library`. Beispielrahmen und Feldbeschriftungen verwenden die gemeinsame Feldvariante. Vergleich mit dem eigenständigen Library-CSS sowie Debug-Markierung bestanden.
  - [x] Beispiele für Auswahlgruppen und kompakte Formularzeilen ergänzt. Auswahlgruppen im Browser mit deaktiviertem Seiten-CSS geprüft.

## Anzeige- und Selbstbedienungsseiten unter Admin-URLs

Diese Direktaufrufe gehören zum Seiteninventar. Ihr Einsatz am Hallenbildschirm oder Tablet bestimmt die Gestaltung. Änderungen daran separat abstimmen.

- [x] Spielübersicht · `upcoming`. Beide Anzeigetabellen verwenden die Library. Bei 390 und 1.440 Pixeln mit gefülltem Spielplan geprüft.
- [x] Aktuelle Spiele · `current_matches`. Die Feldübersicht verwendet die Library-Anzeigetabelle. Ausrichtung und Namenspräfix sind CSS-gesteuert. Die dynamische Schriftanpassung bleibt erhalten.
- [x] Nächste Spiele · `next_matches`. Die Liste verwendet dieselbe Anzeigetabelle mit Zellabständen für den Spielplan. Bei beiden Prüfbreiten geöffnet.
- [x] Selbstanmeldung · `self_check_in`. Die Spielerwahl verwendet eine Library-Aktionskachel mit Anwesenheitszustand. Zeilenskalierung und Messhilfe verwenden CSS. Mit Testspielern bei beiden Prüfbreiten geöffnet.

## Abgleich bei neuen Seiten

Die Liste folgt den [Turnierrouten](../../../static/js/ctournament.js), den [Spielrouten](../../../static/js/cmatch.js), der [Nationenstatistik](../../../static/js/cnationstats.js), der [Offiziellenstatistik](../../../static/js/cto_stats.js) und den [serverseitigen Adminrouten](../../../bts/bts.js). Für Reiter ohne eigenen Pfad sind die [Einstellungsnavigation](../../../static/js/settings_workspace.js), [Profilansichten](../../../static/js/display_settings.js), [Urkunden](../../../static/js/certificates.js), [Geräte](../../../static/js/devices_workspace.js) und das [Sprachsystem](../../../static/js/speech_workspace.js) maßgeblich.
