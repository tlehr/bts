# Zahlungsabgleich und Regressionstests

`npm run test:payments` prüft Zahlungen, Stornos, Kasse und BTP-Abgleich mit
isolierten Testdaten sowie die Summen in Chrome. Die Unit-Tests laufen auch mit
dem regulären `npm test`. Es wird keine Verbindung zum echten BTP aufgebaut.

Für Änderungen am Zahlungsablauf gelten folgende Regeln:

- Das BTS-Zahlungsjournal zählt lokale Zahlungen und Stornos. BTP-Rückläufe
  bestätigen diese Datensätze; sie sind keine zusätzlichen Einnahmen oder
  Auszahlungen. Unabhängige BTP-Zahlungen bleiben erhalten.
- Kasse, Zahlungsübersicht und Stornodialog verwenden dieselbe Zuordnung.
  Spielersummen allein belegen keine Identität zweier Zahlungen.
- Jeder BTP-Schreibversuch wird vor dem Versand atomar mit seiner GUID
  gespeichert. Erfolgsbestätigungen werden pro Teilzahlung gespeichert.
- Nach einer verlorenen Antwort oder einem Absturz wird ein möglicherweise
  ausgeführter Schreibauftrag nicht erneut gesendet. Der Abgleich läuft weiter;
  ein passender Rücklauf bestätigt die Zahlung. Ohne Bestätigung bleibt die
  Übertragung als ungeklärt sichtbar und muss in BTP geprüft werden.
- Fehler vor der Übertragung und ausdrückliche Ablehnungen dürfen mit derselben
  GUID wiederholt werden. Neue Stornos und Korrekturen erhalten eigene GUIDs und
  übernehmen keine Versandbestätigungen der ursprünglichen Zahlung.

Die Tests decken unter anderem fehlende GUIDs, alte Zeitstempel ohne Sekunden,
mehrfache positive und negative Rückläufe, geänderte Reihenfolgen, Teilabbrüche,
konkurrierende Sender, Datenbankfehler und Neustarts ab. Der Browserfall für
130 EUR bar, -130 EUR Storno, 130 EUR Karte und weitere 10 EUR Karte muss stets
140 EUR bezahlt ergeben. Eine zusätzliche unabhängige Zahlung muss auch dann
gezählt werden, wenn die BTP-Rückläufe der lokalen Zahlungen noch fehlen.

## Kassen-Dialog

In der Buchhaltung startet „Kassiervorgang starten“ den gemeinsamen Ablauf für
Kundenauswahl, zusätzliche Artikel, sofort oder später bezahlte Artikel, weitere offene
Posten, Zahlungsart und Abschlusskontrolle. Neue Artikel werden dem oben
ausgewählten Kunden beziehungsweise Unterkonto zugeordnet.
Angehakte Positionen werden mit ihrem gesamten offenen Betrag bezahlt.
Bereits vorhandene Teilzahlungen bleiben berücksichtigt. Barzahlung mit Rückgeld
wird unterstützt. Abbrechen verwirft
den Entwurf; Artikel und Zahlung werden erst beim Abschluss atomar gespeichert.
Der Dialog hat drei Seiten: Auf Seite 1 werden Kunde und Posten ausgewählt.
„Weiter“ öffnet Seite 2 mit Betrag, Zahlungsart, Rückgeld und Notiz.
Zur Auswahl stehen „Bar“, „Karte“ und „Auf Rechnung“. Seite 3 zeigt das erzeugte
PDF zur Kontrolle, bevor etwas gespeichert wird: Quittung bei Bar- oder
Kartenzahlung, Rechnung bei „Auf Rechnung“ und eine Buchungsübersicht bei
vollständig später bezahlten Artikeln. Diese Übersicht bestätigt keine Zahlung.
Unter dem Dokument stehen „Zurück“, „Buchen“, „Buchen & Drucken“ und „Abbrechen“.
Bei Barzahlung öffnen die Buchungsaktionen zunächst den Barzahlungsdialog:
erhaltenen Betrag über „Passend“, einen aus Münz- und Scheinstückelungen
berechneten Vorschlag oder per Freitext eingeben. Das Rückgeld wird in Cent
berechnet. Erst bei ausreichendem Betrag folgt die Übersicht zur Übergabe von
Rückgeld und neuen Artikeln. Erst deren Bestätigung speichert die Buchung und
startet gegebenenfalls den Druck. Abbrechen oder Escape kehrt ungebucht zur
Dokumentvorschau zurück. Erhaltener Betrag und Rückgeld werden an der Zahlung
gespeichert; der Kassenbestand steigt nur um den tatsächlich geschuldeten Betrag.
Die Wiederaufnahme einer unbestätigten Buchung verwendet denselben Auftrag und
fordert keine erneute Geld- oder Warenübergabe.
„Zurück“ erhält Auswahl und Zahlungseingaben; Änderungen erzeugen eine neue
Vorschau. Abbrechen speichert weder Artikel noch Zahlungen oder neue Unterkonten.
Die Vorschau verwendet dieselbe serverseitige Prüfung wie die Buchung und
reserviert keine Belegnummer. Fehler beim Erzeugen der Vorschau sperren beide
Buchungsaktionen. Auch nach erfolgreicher Vorschau prüft die Buchung erneut auf
geänderte Kontostände und Preise.
„Auf Rechnung“ erstellt die Rechnung zusammen mit den neuen Artikelbuchungen
atomar, ohne Zahlungseingang, Kassenbewegung oder BTP-Zahlungsauftrag. Der
Rechnungsbetrag bleibt offen. Bereits berechnete Posten werden mit Verweis auf
die vorhandene Rechnung abgewiesen. Auch reine Rechnungen ohne neue Artikel
werden bei verlorenen Antworten nur einmal angelegt.
Bis zum Abschluss auf Seite 3 wird nichts gespeichert. Für ausschließlich
später bezahlte Artikel werden Betrag und Zahlungsart nicht abgefragt.
„Buchen & Drucken“ druckt in diesem Fall die Buchungsübersicht. Gebuchte Zahlungen
und Stornierungen werden
weiterhin über das Menü „Zahlungen“ verwaltet; die Kasse enthält dafür keinen
zusätzlichen Bereich.
Der Dialog beginnt mit „Kunde“: zuerst Landesverband oder Verein in einem
gemeinsamen Dropdown, anschließend die zugehörige Person im Unterkonto-Dropdown.
Ohne Person wird auf den Verein oder Verband selbst gebucht. Ein neuer Name kann
im zweiten Dropdown als Unterkonto vorgemerkt werden. Dieses wird erst gemeinsam
mit der Buchung atomar gespeichert; Abbrechen legt kein Konto an. Bestehende
Personen werden bei gleichem Namen und passender Zuordnung wiederverwendet.
Neue Konten sind lokale Buchhaltungskonten und keine BTP-Spielermeldungen.
Darunter steht der gemeinsame, dauerhaft sichtbare Bereich „Offene Posten und
neue Artikel“. Dort werden offene Posten des Kunden und seines Überkontos sowie
weitere Posten innerhalb des gewählten Vereins oder Landesverbands angeboten.
Die Artikelauswahl mit Menge und Plus-Knopf steht oberhalb einer gemeinsamen
Liste. Gleiche neue Artikel werden in einer Zeile mit addierter Menge dargestellt;
die neu hinzugefügte Menge wird standardmäßig zur sofortigen Zahlung ausgewählt.
Beim Ergänzen derselben Artikelzeile wird deren gesamte neue Menge ausgewählt. Die Menge hat
Pfeiltasten nach oben und unten. Die Liste beginnt mit den neuen Artikeln, danach
folgen die offenen Posten, gruppiert nach Artikeltyp, etwa „Offen: 4 × Bälle“
oder „Offen: 16 × Meldegeld“. Einzelne Konten bleiben darunter auswählbar.
Bei teilweise bezahlten Positionen weist die Überschrift darauf hin; die Menge
zählt die Artikel der noch nicht vollständig beglichenen Positionen.
Die Gruppen offener Posten sind anfangs eingeklappt. Neue Artikel bleiben direkt
sichtbar und sind standardmäßig angehakt. Angehakte Posten werden bezahlt;
für spätere Zahlung wird das Häkchen entfernt. Unter der letzten offenen Gruppe
steht die gemeinsame Summe „Jetzt zahlen“. Im Kassen-Dialog gibt es keine
Teilbetragseingabe. Bestehende Posten bezahlen und neue Artikel für später
buchen ist in einem Abschluss möglich. Die Artikelerfassung und die vorgemerkten
Artikel haben keinen Aufklappmechanismus. Artikel können bereits
vor der Kundenauswahl vorgemerkt werden. Ihre Kosten folgen dem oben gewählten
Kunden auch bei einem Wechsel der Auswahl. Eine zusätzliche Kundenauswahl im
Artikelbereich entfällt. Erst nach gültiger Kundenauswahl ist das Buchen möglich.

Der Server ermittelt Preise und offene Beträge. Geänderte Kontostände oder Preise
machen einen alten Entwurf ungültig. Dieselbe Buchungskennung wird auch bei
gleichzeitigen Anfragen nur einmal gespeichert. Fehlt im Browser die Bestätigung,
wird die Anfrage für eine Wiederaufnahme gespeichert und mit derselben Kennung
erneut geprüft. Quittungen enthalten die tatsächlich bezahlten Positionen.

`npm run test:cashier` führt die gezielten Server- und Chrome-Prüfungen aus.
`npm run test:payments` umfasst auch diese Prüfungen. Die Browserprüfung nutzt
ein isoliertes Turnier und ein temporäres Backend; echte Buchungen bleiben außen
vor. Desktop- und Mobilansicht, Abbruch, spätere Zahlung, Teilzahlung, Rückgeld,
Quittungsfehler, veraltete Beträge und verlorene Bestätigungen werden geprüft.

## Steuerliche Einordnung des Kassenmoduls

Der Entwicklungsstand enthält keine TSE-Anbindung und keinen DSFinV-K-Export.
Die technischen Tests belegen keine steuerrechtliche Konformität. Die
Barverkaufsfunktionen sind vor einem produktiven Kasseneinsatz anhand des
konkreten Betreibers und seiner aufzeichnungspflichtigen Geschäftsvorfälle
steuerlich einzuordnen. Das BMF ordnet auch Barverkaufsfunktionen innerhalb einer
Verwaltungssoftware als Kassenfunktion ein; eine Gemeinnützigkeit befreit nicht
pauschal von den Anforderungen an elektronische Kassen.

Amtliche Quellen:

- [BMF: Anwendungsbereich des Kassengesetzes](https://www.bundesfinanzministerium.de/Content/DE/FAQ/FAQ-steuergerechtigkeit-belegpflicht.html)
- [Finanzverwaltung NRW: Vereine und Steuern, Seite 55](https://www.finanzverwaltung.nrw.de/sites/default/files/asset/document/vereine_steuern_210624.pdf#page=55)

Quittungen und Rechnungen für Verein und Landesverband verwenden dieselbe Darstellung in
Vorschau und PDF: Meldegelder werden je Einzelpreis zusammengefasst, darunter
stehen je Person die Disziplinen und die Summe. Gleiche Artikel enthalten eine
gemeinsame Position. Ausgabezeitpunkte und Mengen je Ausgabe bleiben
immer sichtbar, soweit sie gespeichert sind. Nur der zusätzliche Vereinsname
entfällt, wenn er dem Rechnungsempfänger entspricht. Bei Spielern
entfällt der Vereinsname in Klammern ebenfalls, wenn er dem Empfänger entspricht. Dies gilt auch
für ältere und stornierte Vereinsrechnungen, ohne gespeicherte Beträge oder
Positionszuordnungen umzuschreiben. Auch Quittungen in der ungebuchten Kassen-Vorschau
zeigen pro Person die Disziplinen und die Summe; persönliche Quittungen behalten
diese Angaben ebenfalls bei.
