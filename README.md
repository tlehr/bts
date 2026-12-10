bts - Badminton Tournament Software
==========

Use [bup](https://github.com/phihag/bup/) at tournaments.

## Development artifacts

Browser checks write screenshots and reports to a new temporary directory and print
its path. Set `BTS_PREVIEWS_DIR` to keep a run in a directory of your choice.
The separate local repository `bts-arbeitsmaterial` holds design drafts,
checklists and archived results for BTS and BUP. Product code, runnable tests
and maintained API and operating documentation belong in the product repositories.

## Docker installation

Build the BTS image from this checkout. Mount a separately prepared BUP checkout
read-only when starting the container. Run these commands from the BTS directory
if BUP is in the sibling directory `../bup`.

```
docker build -t bts-local .
docker run -p 4000:4000 \
  --mount "type=bind,source=$(realpath ../bup),target=/bts/static/bup/dev,readonly" \
  bts-local
```

For local speech, also publish the worker's audio port (`-p 4001:4001` with
the default HTTP configuration). Browsers fetch audio directly from that worker.
See [local speech setup](docs/local-tts-integration.md).

## Manual installation

BTS and BUP are updated independently. Prepare the desired version of BUP in
its own checkout (run `make deps` there). BTS uses the checkout's `js/` modules
on the server and serves its `bup.html` and browser assets under `/bup/`.
For a new installation with sibling checkouts, run from the BTS directory:

    ln -s ../../../bup static/bup/dev
    make

The service installer uses an existing `static/bup/dev` or links it to
`$HOME/bup`. For an existing installation using the former ZIP release, set
`bup_location` to `static/bup/dev` and `bup_index` to `bup.html` in
`config.json` after provisioning the checkout. Restart BTS after switching
BUP versions so the server reloads the matching JavaScript modules.

To start, type

	make run  # Production mode
	make dev  # Development mode

`make dev` prints supervisor startup/restart messages and watches `bts/`.
Editing tests or helper scripts does not restart the tournament server.
Supervisor's “crashing child” means a restart requested by its file watcher;
it does not by itself mean an application crash. With both `make dev` and
`make run`, server diagnostics follow the saved tournament settings in the UI.
Without enabled diagnostics, the server is quiet; actual errors remain visible.
Speech failures are also shown in a prominent banner in every admin window,
including newly opened windows, until the service recovers. Clients subscribe
to the status protocol before receiving notifications; older windows
need a reload to display the new banner and receive no unknown message types.
Worker failures restart only speech management. Causes are logged regardless of diagnostics;
identical repeated speech errors are logged at most once per 30 seconds.
Under tournament settings → Debug, **detailed server diagnostics** enables
sync measurements, slow queue reports, render acknowledgement diagnostics and
tablet operator audit output. The setting takes effect immediately and is saved
with the tournament. Shared queue/database diagnostics appear when enabled for
any tournament. Other existing debug switches remain independent.

`BTS_SERVER_DIAGNOSTICS=1` enables these diagnostics globally;
`BTS_SERVER_DIAGNOSTICS=0` disables the new diagnostics setting globally.
Explicit diagnostic environment variables such as `BTS_BTP_SYNC_TIMING=1`,
`BTS_TABLETOPERATOR_AUDIT=1` or `BTS_SCORE_PRESS_TIMING=1` still enable their own
output. Leave these variables unset to control logging through the admin menu
with either `make dev` or `make run`.

## Development checks

Run JavaScript linting with `npm run lint:js` or `make eslint`, and tests with
`npm test`. The full suite includes simulator integration tests and therefore
requires the separate `bts-testclient` checkout with installed dependencies
(default `../bts-testclient`, or set `BTS_TESTCLIENT_DIR`). Server startup itself
does not require the testclient. Linting includes the server, browser code, tests
and compatibility starters.
The configuration uses ES2022 syntax and Node globals, with Mocha globals for
tests. Tests and debug scripts allow console output; server console calls still
need an explicit exemption.

ESLint is pinned to 8.57.1 for the existing Node 19 runtime and `.eslintrc`
configuration. This is a legacy compatibility choice: ESLint 8 is no longer
maintained. Upgrading to a maintained ESLint version requires a newer Node
runtime and configuration migration; see the
[ESLint prerequisites](https://eslint.org/docs/latest/use/getting-started#prerequisites).
The lint command reports existing rule violations; parser support does not
imply that the entire repository is free of lint errors.

# Usage

To start a display, go to http://IP:4000/d2 , where 2 is the court number (alternatively, just `/d`).
To start an umpire panel, go to http://IP:4000/u2 , where 2 is the court number (alternatively, just `/u`).

## Lokales Testdashboard

Der Testclient liegt im eigenen Repository `../bts-testclient`. Dort einmal
`git submodule update --init --recursive` und `npm ci` ausführen. Bei einem anderen
Speicherort `BTS_TESTCLIENT_DIR` auf dessen absoluten Pfad setzen.

BTS wie üblich mit `make dev` oder `make run` starten. Das separate Testwerkzeug
startest du mit `npm run debug:dashboard`; öffne danach
<http://127.0.0.1:4444>. Wähle Server und Turnier und starte den Test dort.
Das Öffnen der Oberfläche startet keine Simulation. Die vorhandenen Konsolen-
und Benchmark-Befehle bleiben verfügbar.

Unter **Ablauf & Warteschlangen** gibt es Ablaufpläne für Punkte, Spielende,
BTP-Sync, Vorbereitung/Aufrufe und das Laden der Admin-Übersicht. Klicke einen
Schritt für letzte Dauer, Mittelwert, p95, Maximum, Fehler und einen Zeitgraphen.
Die Zeitleiste eines einzelnen Vorgangs zeigt ausgeführte Schritte, überlappende
Arbeit, Lock-Warten und Lock-Halten. Beobachtete Blockierer lassen sich öffnen;
ein Konflikt erklärt nicht zwangsläufig die gesamte Wartezeit, die auch Scheduling
enthält. Verschachtelte/parallel ausgeführte Zeiten werden nicht addiert.

**Verarbeitungsschritte und Locks aufzeichnen** ist im Test standardmäßig aktiv.
Es aktiviert zusätzliche Server-Telemetrie über eine alle Sekunde erneuerte
10-Sekunden-Freigabe. Ohne weitere Abfragen läuft diese automatisch aus; sie
schaltet keine Konsolenlogs ein. Für Vergleiche ohne Detailaufzeichnung lässt sich
die Checkbox ausschalten; auf der Konsole gilt `--no-processing-traces`.
Warteschlangenmessungen bleiben verfügbar. p95 der Verarbeitungsschritte basiert
auf den letzten bis zu 256 Ausführungen je Messstelle in der serverweiten
Diagnosesitzung; Punkt-Empfangswerte bleiben davon unabhängig.

**Bericht herunterladen** liefert JSON, auch während des Tests als entsprechend
markierten Zwischenbericht. Er enthält kumulative Empfangs-/Payload-Werte,
Zeitreihen, aufgezeichnete Vorgänge mit Locks, Test-/Diagnoseereignisse und
Einstellungen. Die Live-Graphen zeigen maximal fünf Minuten; der Export bewahrt
bis zu 43.200 Samples, 5.000 Vorgänge/Punktzuordnungen und 10.000 Ereignisse.
Der Server puffert 500 abgeschlossene Vorgänge, maximal 64 gleichzeitig laufende
Vorgangshandler und 160 Schritte pro Vorgang; der Client holt neue Berichte über
einen Cursor ab. Normales Überschreiben des bereits abgeholten Serverpuffers ist
kein Datenverlust. Lücken, ausgelassene Schritte/Locks und Exportlimits werden
explizit ausgewiesen. Ein neuer Test ersetzt den aktuellen Download; vorher
speichern. Ältere Rohlogs unter `/tmp` werden nicht automatisch importiert.

Gemessen wird bis zum WebSocket-Empfang bei den simulierten TV-/Admin-Clients.
Versandschritte im Server messen die Übergabe an WebSocket, keine bestätigte
Netzwerkzustellung. Serverzeiten und Client-Empfangszeiten werden separat geführt,
auch wenn beide Prozesse verschiedene Rechner/Uhren verwenden. Browser-Rendering
und tatsächliche Audioausgabe gehören nicht zu diesen Messungen.

# Helper scripts

- `./debug/btp/fetch-btp.js` - Fetch data from BTP via TPNetwork protocol
- `./debug/btp/decode-packet.js HEX` - Decode a single gzip-compressed packet from a Wireshark hex dump, with or without a BTP length header.

`npm run debug:benchmark-sequence` runs one ten-minute live comparison with
light automatic preparation and staged compaction. Batch sync writes are
temporarily disabled in the default `combined-responsive-single-writes` profile;
the explicit `combined-responsive` profile retains the previous batch configuration.

`npm run debug:isolated-sync` compares individual and batch sync writes using
identical snapshots of the local tournament. It opens only temporary replicas,
checks paired final documents and reloads, and measures concurrent point context/
write/notification work, the real admin tournament request, and manual announcement
notification serialization. It also includes controls without a sync and writes
reports and CPU profiles to `/tmp/bts-isolated-sync-*`. Browser rendering,
network delivery, match allocation and audible speech start are outside this
diagnostic. Source files must remain unchanged during capture and diagnosis.

`npm run debug:isolated-admin` compares full admin reloads with deferred histories
of finished matches, on identical disposable replicas. Both variants use single
sync writes. It measures concurrent point/admin/announcement work with and without
a synthetic sync, verifies paired persisted documents and reloads, and writes
reports to `/tmp/bts-isolated-admin-*`. For an exact replay, pass
`-- --source /tmp/bts-isolated-sync-Xi6nEx/snapshot`. The admin UI opts into deferred
histories; edit/scoresheet dialogs load a finished history on demand. Active timers
and bulk scoresheet exports retain full histories. Reload an already open admin
page to load the new client script.

## Lokaler Sprachserver

BTS kann Ansagen mit dem separaten **bts-sprachserver** vorab als WAV erzeugen.
Unter **Ansagen auf diesem Gerät** stehen Browser-TTS, Server-Audio und Automatik
mit Browser-Fallback zur Auswahl. Künftige Spiel-/Vorbereitungsrufe werden im
Hintergrund vorbereitet; eine Generierung löst keine Wiedergabe aus.

Einrichtung, Aktivierung und Betrieb: [Lokale TTS-Integration](docs/local-tts-integration.md).
Für einen lokalen Checkout verbindet ./scripts/configure-local-tts.sh ../bts-sprachserver
die beiden Dienste, ohne Geheimnisse ins Git oder ins Browser-JavaScript zu übernehmen.

### Netzwerkmonitor

Der lesende WebSocket `/ws/monitor/panels?tournament=default` liefert sofort einen vollständigen Gerätestand und aktualisiert ihn bei Akku-, Verbindungs- und Render-ACK-Änderungen. Gleichzeitig eintreffende Änderungen können in einem Stand zusammenlaufen. Alle 30 Sekunden wird der Stand auch bei ruhenden Geräten neu berechnet. Nach einem Verbindungsabbruch genügt ein erneutes Abonnement derselben URL. Der Client sendet keine Nachrichten.

Die Nachricht enthält `type: "panels"` und ein Array `panels` mit `client_id`, `hostname`, `online`, `court_id`, `court_num` (Feldnummer im abonnierten Turnier oder `null`) und, soweit bekannt, `battery` (level von 0 bis 1, charging) und `display_render_stats` (ack_count, avg_roundtrip_ms). Die Daten entsprechen der BTS-Geräteübersicht.


## Barkasse und Geld zählen

Unter **Buchhaltung → Barkasse → Geld zählen** werden die Anzahlen aller
Euro-Münzen und -Scheine eingegeben. Teilsummen und Gesamtsumme erscheinen
sofort mit zwei Nachkommastellen in EUR. Der Kassensturz speichert Stückelung,
Person, Datum und optionale Notiz. Er erzeugt keine Geldbewegung.

Für den rechnerischen Bestand wird der Anfangsbestand vor der ersten
Turnierbuchung erfasst. Barzahlungen, private Einlagen und Rückzahlungen sowie
bekannte Barerstattungen gehen automatisch ein. Geldtransfers von oder an die
Vereinskasse/Bank können zusätzlich dokumentiert werden; sie sind keine
Turniereinnahmen oder -ausgaben. Für Entnahmen zur sicheren Verwahrung werden
verantwortliche Person und Ziel/Aufbewahrungsort erfasst. Private Einlagen werden
im selben Formular gebucht; ihre Rückzahlung bleibt bei der jeweiligen Einlage
im Abschnitt „Private Kasseneinlagen“. Unklare Zahlungswege, Stornierungen ohne
bestätigte Bargeldrückgabe und möglicherweise doppelte BTP-Importe müssen
mit Begründung zugeordnet werden. Bis dahin bleibt der Bestand vorläufig.
Kassenstürze können trotzdem gespeichert werden, dann ohne Kassendifferenz.

Bei geklärtem Bestand wird die Differenz zum gezählten Geld mitgespeichert.
Spätere Buchungen verändern diese historischen Werte nicht. Der Server prüft
Stückzahlen, Cent-Summen und gleichzeitige Buchungsänderungen. Mehrfaches
Absenden derselben Buchung erzeugt keinen weiteren Eintrag.
Die Daten liegen im Turnierfeld `accounting_cash`; das Kassenbuch lässt sich
als CSV exportieren. Ein vollständiges lokales Turnier-Zurücksetzen löscht
auch diese Daten.

## Private Kasseneinlagen

Unter **Buchhaltung → Barkasse → Einlage / Entnahme erfassen** können mit
„Private Einlage (rückzahlbar)“ privates
Wechselgeld und andere Bareinlagen mit Person, Einzahlungsdatum, Betrag in EUR
und optionaler Notiz erfasst werden. Diese Buchungen liegen getrennt unter
`accounting_cash_deposits` im Turnier und verändern weder Turniereinnahmen noch
Ausgaben oder das Turnierergebnis. Die Übersicht weist ihre Summe separat aus;
ein CSV-Export enthält auch mit Begründung stornierte Einlagen. Eine Stornierung
korrigiert eine fehlerhafte Erfassung und dokumentiert keine Rückzahlung.
„Als zurückgezahlt buchen“ dokumentiert die vollständige Rückzahlung mit Datum.
Unter „Offene Auszahlungen“ werden noch nicht zurückgezahlte Einlagen gemeinsam
mit offenen Auslagenerstattungen summiert. Teilrückzahlungen sind derzeit nicht
vorgesehen. Die Summe der Einlagen ist kein aktueller Kassenbestand.

## Ausgaben und private Auslagen

Unter **Buchhaltung → Ausgaben** werden Belegdatum, Verwendungszweck, Kategorie,
Betrag in EUR und optional eine Notiz erfasst. Bei privaten Auslagen ist die
auslegende Person erforderlich. Direkte Vereinszahlungen und noch zu erstattende
Auslagen werden getrennt ausgewiesen. „Als erstattet buchen“ dokumentiert eine
bereits erfolgte Erstattung mit Datum; es löst keine Überweisung aus.
„Privat ausgelegt – aus Kasse entnommen“ erfasst eine bereits aus der Kasse
erstattete Auslage direkt mit Person und Entnahmedatum. Sie zählt zu den
Ausgaben, aber nicht mehr zu den offenen Erstattungen; der CSV-Export
kennzeichnet diese Zahlungsart gesondert.

Pro Ausgabe lassen sich bis zu 20 Belegfotos (JPG, PNG, WebP) oder PDFs mit jeweils
maximal 15 MB ablegen, auch nachträglich. Die Beträge werden manuell eingetragen;
es erfolgt keine automatische Texterkennung. Stornierungen erfordern einen Grund
und erhalten Originalbuchung, Belege und Änderungshistorie. Korrekturen erfolgen
über Stornierung und neue Erfassung.

Die Übersicht zeigt Ausgaben, offene Erstattungen und Einnahmen abzüglich aller
aktiven Ausgaben, einschließlich noch nicht erstatteter Auslagen. Diese Differenz
ist daher kein Kassenbestand. Der CSV-Export enthält sämtliche Ausgaben samt
Erstattungsstatus, Stornierungsgrund und Belegnamen; stornierte Ausgaben werden
nicht in die angezeigten Summen eingerechnet. Es handelt sich noch nicht um einen
vollständigen Abschlussbericht mit eingebetteten Belegen.

Die Buchungsdaten liegen im Turnierfeld `accounting_expenses`, die Originalbelege
separat unter `data/accounting_receipts/`. Für eine vollständige Sicherung müssen
**Turnierdaten und dieser Ordner gemeinsam** gesichert werden. Ein alleiniger
Turnier-JSON-Export enthält die Belegdateien nicht. Bilder und PDFs werden nicht
in Spielstands-Updates eingebettet. Andere geöffnete Buchhaltungsseiten können
den aktuellen Ausgabenstand über „Aktualisieren“ abrufen.

## Zahlungen und Ergebniskorrekturen

Unter **Beleg → Dokument auswählen → Beleg stornieren** lassen sich Rechnungen
und Quittungen mit Begründung stornieren. Der Originalbeleg bleibt mit seinen
ursprünglichen Positionen, Beträgen und seiner Nummer erhalten und wird als
storniert gekennzeichnet. Ein eigener Stornobeleg mit negativer Summe, eigener
Nummer, Datum und Verweis auf den Originalbeleg kann als PDF ausgegeben werden.
Ein Belegstorno verändert keine Leistungsbuchungen oder Zahlungseingänge und
bestätigt keine Rückzahlung. Fehlerhafte Zahlungen müssen separat storniert
werden. Stornierte Rechnungen werden nicht mehr zur Zahlung angeboten.

Unter **Zahlung → Gebuchte Zahlungen → Einzelne Posten entfernen** können
zugeordnete Posten gezielt aus einer Zahlungsbuchung entfernt werden. Der Dialog
zeigt ursprüngliche Einzelbeträge, den zu entfernenden Betrag und den Restbetrag.
Die ausgewählten Posten werden wieder offen; die zugrunde liegenden Leistungen
bleiben bestehen. Die alte Zahlung wird nachvollziehbar aufgehoben und der
Restbetrag neu zugeordnet. Zugehörige eindeutige Quittungen werden zusammen mit
der Zahlungskorrektur atomar storniert; eine neue konsolidierte Quittung über den
Restbetrag wird gespeichert. Der Abschlussdialog bietet diese Quittung und die
Stornobelege direkt zum Drucken an. Bei vollständiger Aufhebung entsteht keine
Null-Euro-Quittung. Eine reale Rückzahlung erfolgt nicht automatisch.

Für den BTP-Abgleich werden Gegenbuchung und verbleibende Zahlung mit eigenen,
bei Wiederholungen stabilen GUIDs übertragen. Die verbleibende Zahlung wartet
auf die bestätigte Gegenbuchung. Historische Buchungen ohne eindeutige
Einzelbeträge oder mit nicht trennbaren gemischten Quittungen werden mit einer
Begründung abgewiesen, statt Beträge zu schätzen.

Beim Buchen wird der **Zahler** ausdrücklich ausgewählt; die vorausgewählte
Person bzw. Organisation entspricht der geöffneten Käuferzeile. Die Auswahl der
bezahlten Posten ändert den Zahler nicht. Die Zahlungsbuchung und ihre neue
Quittung übernehmen den ausgewählten Zahler. Unter **Zahlung → Gebuchte Zahlungen
→ Zahler korrigieren** kann eine falsche Zuordnung mit Grund berichtigt werden;
die vorherige Zuordnung bleibt in der Änderungshistorie gespeichert. Betrag,
Spielerzuordnungen und BTP-Übertragungen bleiben dabei unverändert. Bereits
ausgestellte Belege müssen bei Bedarf separat storniert werden.

Im Vereinsdialog erscheinen auch zugehörige Sammelzahlungen eines Landesverbands,
selbst wenn sie vollständig auf Spieler verteilt und bereits vom BTP bestätigt
wurden. Der Dialog zeigt den ursprünglichen Zahler und den Gesamtbetrag. Ein
Storno betrifft immer die ganze ursprüngliche Zahlung, auch bei Anteilen für
andere Vereine; darauf weisen Dialog und Bestätigung ausdrücklich hin.

Unter **Zahlung → Gebuchte Zahlungen → Zahlung stornieren** wird eine Zahlung mit
Begründung rückgängig gemacht. Die ursprüngliche Buchung bleibt erhalten;
zugeordnete Rechnungen und Positionen werden wieder offen. Zugehörige Quittungen
werden als storniert angezeigt. Das gilt auch für einzelne importierte
BTP-Zahlungen. Ein zweiter Storno derselben Zahlung erzeugt keine weitere Buchung.

Für den BTP-Abgleich erhält die Gegenbuchung einen negativen Betrag und eine
eigene GUID. Sie wird erst gesendet, wenn die ursprüngliche Zahlung in BTP
bestätigt ist. Unterbrochene Übertragungen verwenden dieselbe GUID erneut;
solange die Bestätigung fehlt, zeigt der Zahlungsdialog dies an. Die Annahme
negativer Zahlungsbuchungen muss mit der eingesetzten BTP-Version im Testturnier
geprüft werden; die automatischen Tests verwenden simulierte Protokollantworten.

Ein falsches abgeschlossenes Ergebnis lässt sich im Spiel-Dialog über
**Spiel wieder öffnen** korrigieren. Werden danach in BTP die Folgerunden geändert,
BTP erneut synchronisieren. Meldet BTP andere Teilnehmer für ein bereits
vorbereitetes oder aufgerufenes Spiel, zeigt dessen Dialog den Konflikt und
**BTP-Korrektur übernehmen**. Die Bestätigung nennt alte und neue Teilnehmer sowie
den bisherigen und den von BTP gemeldeten Spielstand. Jedes betroffene Spiel wird
gezielt freigegeben; andere Konflikte bleiben geschützt.

Die nächste Synchronisierung übernimmt die freigegebene Paarung nur bei weiterhin
unverändertem lokalem und BTP-Stand. Der alte lokale Stand wird am Spiel unter
`btp_correction_history` archiviert, die bisherige Feldbelegung freigegeben und
zugeteilte Tabletbediener zurück in die Warteliste gestellt. Die korrigierte
Paarung bleibt zurückgestellt und muss ausdrücklich neu aufgerufen werden.
Neue Punkte oder weitere BTP-Änderungen erfordern eine erneute Prüfung/Freigabe.

Isolierte Prüfungen ohne echte Turnierdaten:

```sh
node_modules/.bin/mocha test/test_payment_cancel.js test/test_btp_participant_guard.js
BTS_PREVIEWS_DIR=/tmp/bts-corrections-check node test/browser/admin-ui/browser-check.js --corrections-only
```
