# BTS – Badminton Tournament Software

## Was ist BTS?

BTS unterstützt die Turnierleitung bei der Durchführung von Badmintonturnieren. Im Leitstand sieht sie, welche Spiele laufen, welche als Nächstes anstehen und welche Felder frei sind. Von dort aus kann sie Spiele vorbereiten, Spieler und Offizielle aufrufen und den Spielstand verfolgen.

## Wie arbeiten BTS, BUP und BTP zusammen?

| Anwendung | Aufgabe am Turniertag |
| --- | --- |
| **BTP** | Hier verwaltet die Turnierleitung das Turnier, die Meldungen und die Auslosung. BTS übernimmt die Spielplandaten aus BTP und übermittelt Ergebnisse zurück. |
| **BTS** | Der Server verbindet den Spielplan mit dem Geschehen in der Halle. Er stellt den Leitstand bereit und versorgt die angeschlossenen Geräte mit den für ihre Aufgabe benötigten Daten. |
| **BUP** | Das Badminton Umpire Panel stellt die Bedienoberflächen und Anzeigen bereit. Über das Geräteprofil kann ein Gerät beispielsweise als Schiedsrichtertablet, zur Anmeldung, zum Selbst-Check-in oder als Hallenanzeige eingesetzt werden. |

Ein Beispiel: Ein ausgelostes Spiel erscheint aus BTP im BTS-Leitstand. Die Turnierleitung ruft es auf ein Feld. Der Schiedsrichter erfasst die Punkte am BUP-Tablet. Der Spielstand erscheint im Leitstand und auf der Hallenanzeige, das Ergebnis wird mit BTP abgeglichen.

## Wie installiere ich BTS und BUP?

Für die Installation auf einem Linux-Rechner brauchst du Git, GNU Make, Node.js mit npm und eine Internetverbindung zum Laden der Abhängigkeiten. BTS stellt die BUP-Seiten über seinen Webserver bereit. Auf Tablets und Hallenanzeigen genügt ein Browser.

**1. Beide Projekte herunterladen.** Führe die Befehle in dem Verzeichnis aus, in dem die beiden Projektordner nebeneinander liegen sollen. Für diese Forks ist jeweils `main` die Referenz.

```sh
git clone --branch main https://github.com/tlehr/bts.git
git clone --branch main https://github.com/tlehr/bup.git
```

**2. BUP vorbereiten und mit BTS verbinden.** Der symbolische Link macht denselben BUP-Stand für den BTS-Server und die Browser verfügbar.

```sh
make -C bup deps
cd bts
ln -s ../../../bup static/bup/dev
make deps
```

**3. BTS starten und den Leitstand öffnen.**

```sh
make run
```

Beim ersten Start legt BTS die Datei `config.json` aus der mitgelieferten Vorlage an. Mit den Standardeinstellungen erreichst du am Server den [BTS-Adminbereich](http://localhost:4000/admin/) und die [BUP-Oberfläche](http://localhost:4000/bup/). Auf einem Tablet oder Hallenbildschirm im selben Netzwerk ersetzt du `localhost` durch die IP-Adresse des BTS-Rechners, zum Beispiel `http://192.168.1.10:4000/bup/`.
