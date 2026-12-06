# Zahlenfelder im BTS-Adminbereich

Stand 6. Dezember 2026, anhand des UI-Quellcodes. Die Tabellen nennen die erreichbaren Grenzen und die Schrittweite bei direkter Eingabe. Gleiche Konfigurationen sind zusammengefasst. „Offen“ bedeutet, dass das Eingabefeld kein ausdrückliches Maximum setzt. Abweichende Prüfungen beim Speichern und abweichende Pfeilschritte sind, soweit angegeben, separat ausgewiesen.

## Zeitdauerfelder

Alle folgenden Felder verwenden `btsUI.duration`, CSS-Klasse `input.duration-input` und Kennzeichnung `data-bts-ui="duration"`. Grenzen stehen im sichtbaren Format Minuten:Sekunden. Ein Intervall von 1 s erlaubt beispielsweise `30:30`, auch wenn das Turnier diesen Wert als 30,5 Minuten speichert. Bei einem Feld ohne eigenes Maximum setzt die Library die Grenze auf `99:59,99`. In ganzen Sekunden ist dadurch `99:59` der größte gültige Wert.

| Bereich | Feld | Minimum | Maximum | Intervall |
|---|---|---:|---:|---:|
| BTP-Verbindung | Abgleichintervall | 0:00,001 | 99:59,99 | 1 ms |
| Einspielen | Spielbereit nach | 0:00 | 99:59 | 1 s |
| Einspielen | Spielstart nach | 0:00 | 99:59 | 1 s |
| Spiele in Vorbereitung | Mindestabstand zwischen Vorbereitungsaufrufen | 0:00 | 5:00 | 1 s |
| Spiele in Vorbereitung | Zeitregel vor eigener Ansetzung | 0:00 | 180:00 | 1 s |
| Spiele in Vorbereitung | Zeitregel relativ zum ersten nicht nutzbaren Spiel | 0:00 | 180:00 | 1 s |
| Spiele auf freie Felder aufrufen | Mindestzeit in Vorbereitung | 0:00 | 180:00 | 1 s |
| Spiele auf freie Felder aufrufen | Zeitregel vor eigener Ansetzung | 0:00 | 180:00 | 1 s |
| Spiele auf freie Felder aufrufen | Zeitregel relativ zum ersten nicht nutzbaren Spiel | 0:00 | 180:00 | 1 s |
| Technische Offizielle | Pause nach Einsatz | 0:00 | 60:00 | 1 s |
| Tabletbedienung | Pause nach Einsatz | 0:00 | 99:59 | 1 s |
| Sprache und Durchsagen | Pause zwischen Ansagen | 0:00 | 0:05 | 1 ms |
| Bisherige Web-Spielübersichten | Animationspause | 0:01 | 0:20 | 1 s |
| Self-Check-in | Einblenddauer der aufgerufenen Kachel | 0:01 | 1:00 | 1 s |
| Debug | Zeitversatz der Turnieruhr | −99:59,99 | 99:59,99 | 1 ms |
| Punktsystem-Dialog | Pause im Satz, je ein Feld für normalen und letzten Satz | 0:00 | 99:59,99 | 1 ms |
| Punktsystem-Dialog | Pause vor Satz, je ein Feld für normalen und letzten Satz | 0:00 | 99:59,99 | 1 ms |
| Geräteprofil | Tastensperrzeit (`button_block_timeout`) | 0:00 | 0:05 | 1 ms |
| Geräteprofil | Netzwerk-Timeout (`network_timeout`) | 0:00,001 | 10:00 | 1 ms |
| Geräteprofil | Netzwerk-Aktualisierungsintervall (`network_update_interval`) | 0:00,001 | 10:00 | 1 ms |

Für die Einblenddauer der Self-Check-in-Kachel sind beispielsweise `0:12` und `0:13` zulässig. Die Eingabe von `0:12,5` wird bereits beim Bearbeiten abgewiesen. Geräteprofile, Uhrversatz, BTP-Abgleich, Durchsagenpause und die Pausen im Punktsystem haben aktuell Millisekundenschritte. Die vier Pausenfelder im Punktsystem dürfen auch leer sein. Beim Zeitversatz bezeichnet die Grenze den direkt eingegebenen Offset. Die Zielzeit daneben ist ein eigenes Datumsfeld. [Zeitfeld-Komponente](../../../static/ui-library/components/duration.js) · [Konfiguration der Einstellungsseiten und Dialoge](../../../static/js/ctournament.js)

## Zahlenfelder in den Einstellungen

Alle Felder in dieser und der folgenden Tabelle verwenden `btsUI.number`, CSS-Klasse `input.number-input` und Kennzeichnung `data-bts-ui="number"`.

| Bereich | Feld | Minimum | Maximum | Intervall |
|---|---|---:|---:|---:|
| Spiele in Vorbereitung | Ballwechsel, bis ein Nachfolger benötigt wird | 1 | 100 | 1 |
| Spiele in Vorbereitung | Blockregel, maximal so viele Blöcke voraus | 0 | 10 | 1 |
| Spiele in Vorbereitung | Spielanzahl-Regel, maximal so viele Spiele voraus | 0 | 50 | 1 |
| Spiele auf freie Felder aufrufen | Blockregel, maximal so viele Blöcke voraus | 0 | 10 | 1 |
| Spiele auf freie Felder aufrufen | Spielanzahl-Regel, maximal so viele Spiele voraus | 0 | 50 | 1 |
| Sprache und Durchsagen | Ansagegeschwindigkeit | 0,8 | 1,3 | 0,01 |
| Bisherige Web-Spielübersichten | Animationsgeschwindigkeit | 0 | 10 | 1 |
| Bisherige Web-Spielübersichten | Maximale Anzahl Spiele | 10 | 50 | 1 |
| Anzeigeprofil | Skalierung | 20 % | 500 % | 1 Prozentpunkt |
| Punktsystem | Anzahl Sätze | 1 | Offen | 1, Feld gesperrt |
| Punktsystem | Satzende bei, normaler und letzter Satz | 1 | Offen | 1 |
| Punktsystem | Maximalpunkte, normaler und letzter Satz | Satzendpunktzahl, mindestens 1 | Offen | 1 |
| Punktsystem | Pause im Satz bei Punktzahl, normaler und letzter Satz | 0 | Offen | 1 |
| Debug, zufällige Testergebnisse | Letzte Spielnummer | 1 | Offen | 1 |

Bei den Maximalpunkten hängt die Untergrenze vom jeweiligen Satz ab. Die Spielnummer muss beim Ausführen zusätzlich eine sichere JavaScript-Ganzzahl sein. [Einstellungsfelder](../../../static/js/ctournament.js) · [Debug-Spielnummer](../../../static/js/random_results_settings.js)

## Zahlenfelder in Urkunden, Verkauf und Buchhaltung

| Bereich | Feld | Minimum | Maximum | Direkte Eingabe | Pfeilschritt |
|---|---|---:|---:|---:|---:|
| Urkundenexport | Anzahl der Urkunden je Disziplin | 1 | Offen | 1 | 1 |
| Urkundendesigner, Druckbereich | Seitenabstände links, oben, rechts, unten | 0 cm | 100 cm | 0,01 cm | 0,1 cm |
| Urkundendesigner, Druckbereich | Position X und Y | 0 cm | 100 cm | 0,01 cm | 0,1 cm |
| Urkundendesigner, Druckbereich | Breite und Höhe | 1 cm | 100 cm | 0,01 cm | 0,1 cm |
| Urkundendesigner, Textfeld | Position links und oben | 0 cm | 100 cm | 0,01 cm | 0,1 cm |
| Urkundendesigner, Textfeld | Breite | 0,4 cm | 100 cm | 0,01 cm | 0,1 cm |
| Urkundendesigner, Textfeld | Höhe | 0,3 cm | 100 cm | 0,01 cm | 0,1 cm |
| Urkundendesigner, Textfeld | Schriftgröße | 6 pt | 120 pt | 0,1 pt | 1 pt |
| Buchhaltung | Zahlungsfrist | 0 Tage | 365 Tage | 1 Tag | 1 Tag |
| Artikelverwaltung | Anfangsbestand | 0 | Offen im Feld | Beliebige Dezimalstellen, auch leer | 1 |
| Verkauf | Artikelmenge | 0,01 | 100.000 | 0,01 | 1 |
| Kassensturz | Anzahl je Münze oder Schein, 15 Felder von 1 Cent bis 500 Euro | 0 | 100.000 je Stückelung | 1 | 1 |
| Briefpapier, erste Seite und Folgeseiten | Adresse und Druckbereich, jeweils X, Y, Breite, Höhe | 0 mm | 300 mm | 0,5 mm | 0,5 mm |
| Briefpapier, je nach Seitenlayout | Überschrift, Nummer, Datum, Veranstaltung und Seitenzahl, jeweils X und Y | 0 mm | 300 mm | 0,5 mm | 0,5 mm |

Im Urkundendesigner begrenzen zusätzlich die tatsächliche Seitengröße und der Druckbereich die nutzbare Geometrie. Bei Verkaufsmengen prüfen Eingabefeld und Warenkorb Hundertstelschritte. Ein Pfeilklick ändert die Menge um eine Verkaufseinheit. Beim Anfangsbestand prüft der Server zusätzlich auf einen endlichen Wert bis `Number.MAX_SAFE_INTEGER`. Umschalt verzehnfacht bei Library-Zahlenfeldern den Pfeilschritt. [Urkundendesigner](../../../static/js/certificate_designer.js) · [Verkauf](../../../static/js/accounting_checkout.js) · [Kassensturz](../../../static/js/cash_register.js) · [Briefpapier und Artikelverwaltung](../../../static/js/ctournament.js) · [Prüfung des Anfangsbestands](../../../bts/admin.js)

## Dezimalwerte in Textfeldern

Diese fachlich numerischen Eingaben laufen über `input[type=text]`. Sie haben keine Library-Pfeile und kein HTML-Schrittattribut. Die Tabelle nennt die fachliche Verarbeitung.

| Feld | Minimum | Maximum | Verarbeitung |
|---|---:|---:|---|
| Artikelpreis je Verkaufseinheit | 0 EUR | Kein explizites Feldmaximum | 0,01 EUR, maximal zwei Nachkommastellen bei der Eingabe |
| Artikelbuchung in der Anmeldung, Menge | Positiv | Kein explizites Feldmaximum | 0,01, maximal zwei Nachkommastellen bei der Eingabe |
| Zahlungsdialog, freie Einnahme | 0,01 EUR | Kein explizites Feldmaximum | Höchstens zwei Nachkommastellen |
| Barzahlung, erhaltener Betrag | Fälliger Barzahlungsbetrag | 99.999.999,99 EUR | Höchstens zwei Nachkommastellen |
| Ausgaben, Betrag | 0,01 EUR | 99.999.999,99 EUR | Höchstens zwei Nachkommastellen |
| Kassenbewegung, Betrag | 0 EUR beim Anfangsbestand, sonst 0,01 EUR bei manueller Einzahlung oder Entnahme | 99.999.999,99 EUR bei der Kassenbewegung | Höchstens zwei Nachkommastellen |
| Zahlungsdialog, Gesamtbetrag | Aus den Positionen berechnet | Aus den Positionen berechnet | Schreibgeschützt |

[Zahlungsdialoge und Preise](../../../static/js/ctournament.js) · [Barzahlung](../../../static/js/accounting_checkout.js) · [Kassenbewegungen](../../../bts/accounting_cash.js)

## Beispiele im UI-Katalog

| Beispiel | Library-Klasse | Minimum | Maximum | Intervall |
|---|---|---:|---:|---:|
| Blöcke voraus | `number-input` | 0 | 10 | 1 |
| Schrittweite 0,25 | `number-input` | 0 | 2 | 0,25 |
| Mindestabstand | `duration-input` | 0:00 | 5:00 | 1 s |
| Durchsagenpause | `duration-input` | 0:00 | 0:05 | 1 ms |
| Zeitversatz | `duration-input` | −99:59,99 | 99:59,99 | 1 ms |
| Einblenddauer | `duration-input` | 0:01 | 1:00 | 1 s |

[Katalogdefinitionen](../../../static/js/ui_catalog.js)
