# BTS – Badminton Tournament Software

## Was ist BTS?

Der Einsatz von BTS setzt voraus, dass die Turnierleitung das Turnier mit dem **Badminton Turnier Planer (BTP)** verwaltet. In der Spielübersicht sieht sie, welche Spiele laufen, welche als Nächstes anstehen und welche Felder frei sind. Von dort aus kann sie Spiele vorbereiten, Spieler und Offizielle aufrufen und den Spielstand verfolgen.

## Wie arbeiten BTS, BUP und BTP zusammen?

| Anwendung | Aufgabe am Turniertag |
| --- | --- |
| **BTP** | Hier verwaltet die Turnierleitung das Turnier, die Meldungen und die Auslosung. BTS übernimmt die Spielplandaten aus BTP und übermittelt Ergebnisse zurück. |
| **BTS** | Der Server verbindet den Spielplan mit dem Geschehen in der Halle. Er stellt die Verwaltungsoberfläche für die Turnierleitung bereit und versorgt die angeschlossenen Geräte mit den für ihre Aufgabe benötigten Daten. |
| **BUP** | Das Badminton Umpire Panel stellt die Bedienoberflächen und Anzeigen bereit. Über das Geräteprofil kann ein Gerät beispielsweise als Schiedsrichtertablet, zur Anmeldung, zum Selbst-Check-in oder als Hallenanzeige eingesetzt werden. |

Nach der Auslosung in BTP erscheint das Spiel in BTS. Die Turnierleitung ruft es auf ein Feld und der Schiedsrichter erfasst die Punkte am BUP-Tablet. Die Turnierleitung und die Zuschauer in der Halle können den Spielstand verfolgen. Das Ergebnis wird anschließend mit BTP abgeglichen.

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

Beim ersten Start legt BTS die Datei `config.json` aus `config.json.default` an. Für diese Verzeichnisstruktur sind die beiden BUP-Einstellungen bereits passend vorbelegt:

| Einstellung | Wert | Bedeutung |
| --- | --- | --- |
| `bup_location` | `static/bup/dev` | Aus diesem Verzeichnis liefert BTS die BUP-Dateien aus. |
| `bup_index` | `bup.html` | Diese Datei öffnet BTS beim Aufruf von `/bup/`. |

### HTTPS für den Turnierbetrieb einrichten

Richte HTTPS ein, bevor du die Geräte in der Halle verbindest. Damit werden unter anderem Spielernamen, Anmeldestatus und Spielstände auf dem Weg zwischen Browser und BTS verschlüsselt übertragen.

1. Lege fest, unter welcher Adresse die Geräte den BTS-Rechner erreichen, zum Beispiel `bts.turnier.example`. Der Name muss im Hallennetz auf die IP-Adresse des Servers auflösen. Das Serverzertifikat muss diesen Namen als *Subject Alternative Name* enthalten. Verwendest du direkt eine IP-Adresse, muss das Zertifikat diese als IP-Eintrag enthalten.
2. Lege das Serverzertifikat mit seiner Zertifikatskette und den zugehörigen privaten Schlüssel als PEM-Dateien auf dem Server ab. Der Benutzer, der BTS startet, braucht Lesezugriff auf beide Dateien. Der private Schlüssel bleibt auf dem Server. Bei einer eigenen Zertifizierungsstelle installierst du deren öffentliches Stammzertifikat auf den verwendeten Geräten als vertrauenswürdig.
3. Falls `config.json` noch fehlt, lege sie im Verzeichnis `bts` mit `cp config.json.default config.json` an. Passe darin die folgenden vier Einstellungen an. Die Pfade im Ausschnitt sind Beispiele.

```json
{
  "enable_https": true,
  "https_port": 4433,
  "https_key": "/etc/bts/tls/key.pem",
  "https_cert": "/etc/bts/tls/fullchain.pem"
}
```

Änderungen an diesen Einstellungen oder ein erneuertes Zertifikat übernimmt BTS beim nächsten Start. Bei einem bereits installierten Dienst verwendest du dafür `sudo systemctl restart bts.service`.

### BTS starten und ein BUP-Gerät verbinden

1. Starte BTS im Verzeichnis `bts` mit `make run`. Öffne auf diesem Rechner den BTS-Adminbereich unter `https://bts.turnier.example:4433/admin/` (mit deinem Servernamen) und lege für die erste Verbindung ein Turnier an oder verwende ein vorhandenes.
2. Öffne auf dem Tablet im selben Netzwerk `https://bts.turnier.example:4433/u` mit demselben Servernamen. Die Seite sollte ohne Zertifikatswarnung laden. BTS öffnet BUP und übergibt den Turnierschlüssel sowie die Einstellung für das WebSocket-Protokoll `bupws_v2`. Über HTTPS baut BUP die Verbindung automatisch verschlüsselt über `wss://` auf. Bei mehreren Turnieren lässt sich das gewünschte Turnier direkt angeben, zum Beispiel mit `https://bts.turnier.example:4433/bup/#btsh_e=default&bupws_v2=1`. Ersetze `default` durch den Schlüssel aus der Admin-URL `/admin/t/<Turnierschlüssel>/`.
3. Öffne in BTS **Geräte & Logs**. Sobald das Gerät verbunden ist, kannst du ihm dort ein Profil und bei Bedarf eine Halle oder ein Feld zuweisen. Das Profil bestimmt, ob das Gerät beispielsweise die Schiedsrichteroberfläche, den Selbst-Check-in oder eine Hallenanzeige öffnet.

### BTS beim Systemstart mit systemd starten

Führe die folgenden Schritte im Verzeichnis `bts` auf dem Linux-Rechner aus, der das Turnier bereitstellt. Beende einen zuvor mit `make run` gestarteten BTS-Prozess mit **Strg+C**, damit der Dienst den konfigurierten Port übernehmen kann.

Der Dienst läuft unter dem Benutzer `bts`. Dieses Konto benötigt Lesezugriff auf beide Projektverzeichnisse und muss die verwendete Node.js-Datei ausführen können. Wähle dafür einen dauerhaft erreichbaren Installationsort, zum Beispiel benachbarte Verzeichnisse unter `/opt`. Das gilt auch für das Ziel des symbolischen BUP-Links.

```sh
# Dienstkonto, Konfiguration und beschreibbares Datenverzeichnis vorbereiten
id -u bts >/dev/null 2>&1 || sudo useradd --system --user-group --create-home bts
test -e config.json || cp config.json.default config.json
sudo install -d -o bts -g bts data
sudo chown -R bts:bts data

# Rechte aus Sicht des Dienstes prüfen
# TLS-Pfade an die Werte aus config.json anpassen
sudo -u bts test -r /etc/bts/tls/key.pem
sudo -u bts test -r /etc/bts/tls/fullchain.pem
sudo -u bts test -r "$PWD/config.json"
sudo -u bts test -r "$PWD/static/bup/dev/bup.html"
sudo -u bts "$(command -v node)" --version

# Dienst installieren, für den Systemstart aktivieren und sofort starten
sudo make install-service NODE_BINARY="$(command -v node)"
systemctl status bts.service
```

Bei erfolgreichem Start zeigt `systemctl status` den Zustand `active (running)`. Der BTS-Adminbereich ist unter derselben HTTPS-Adresse dann auch nach einem Neustart des Rechners wieder erreichbar. Startmeldungen und Fehler kannst du mit `sudo journalctl -u bts.service -b` nachlesen.
