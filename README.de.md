# Protocol Droid

> 🇩🇪 Deutsch · [🇬🇧 English](README.md)

**Besprechungen in Obsidian absturzsicher aufnehmen und daraus ein Transkript mit Sprechern machen — auf deinem Rechner, ohne Cloud und ohne Konto.**

[![License: AGPL-3.0](https://img.shields.io/badge/license-AGPL--3.0-blue.svg)](LICENSE) [![Docs: CC BY-SA 4.0](https://img.shields.io/badge/docs-CC%20BY--SA%204.0-lightgrey.svg)](LICENSE-DOCS) [![Release](https://img.shields.io/gitea/v/release/jkaindl/protocol-droid?gitea_url=https%3A%2F%2Fgit.jkaindl.de&label=release)](https://git.jkaindl.de/jkaindl/protocol-droid/releases) ![Platform](https://img.shields.io/badge/platform-Obsidian%201.15.1%2B%20·%20desktop%20%26%20mobile-7c3aed)

Protocol Droid nimmt eine Besprechung in kurzen Stücken direkt auf die Platte auf, zeigt die Aufnahmequalität live an und stellt die Aufnahme wieder her, wenn Obsidian oder das Gerät abstürzt. Am Desktop kann es die Aufnahme danach lokal transkribieren und kennzeichnen, wer gesprochen hat. Es läuft am Desktop und auf iOS (`isDesktopOnly: false`); die Aufnahme selbst braucht kein weiteres Plugin.

<img src="https://git.jkaindl.de/jkaindl/protocol-droid/raw/branch/main/docs/images/hero.png" alt="Das Obsidian-Fenster während einer Aufnahme: links der Datei-Explorer, in der Mitte eine Notiz und rechts das Panel von Protocol Droid mit dem Titel der Besprechung, der laufenden Zeit, dem Pegelbalken und der Zeile No issues detected unter Recording quality" width="600">

Dies ist eine Entwicklungsversion; sie ist noch nicht im Community-Store.

## Funktionen

- **Aufnehmen.** Ein Tipp startet eine Besprechung: ein Ordner mit einer Notiz, dem Audio in kurzen Stücken (`.m4a`, 48 kbit/s, `audio/mp4`) und einem Manifest (`aufnahme.json`), mit dem sich eine unterbrochene Aufnahme wiederherstellen lässt. Titel, Ankündigung und Aufnahmeordner stellst du im Panel und in den Einstellungen ein; der Befehl „Aufnahme starten oder stoppen“ nutzt den Entwurf des Panels.
- **Qualität während der Aufnahme sehen.** Pegel, Rauschen, zu leise Sprache und Lücken erscheinen mit Symbol und Wort, nie nur als Farbe. Am Desktop entscheidet ein kleines Sprachmodell (Silero), was als Sprache zählt.
- **Importieren** einer vorhandenen Audiodatei aus dem Vault oder von der Platte; sie wird zu einer Besprechung wie eine Aufnahme.
- **Transkribieren (Desktop).** „Besprechung transkribieren“ führt Spracherkennung und Sprechertrennung lokal aus und schreibt `transkript.json` neben die Notiz; der Tab „Besprechungen“ zeigt es als Zeit · Person N · Text. Standardmäßig startet es nach einer Aufnahme oder einem Import von selbst, sobald die Modelle geladen sind.
- **Live-Text (Desktop, optional, standardmäßig aus).** Während der Aufnahme kann ein grober Text Phrase für Phrase erscheinen. Er ist flüchtig und wird nie gespeichert; das Transkript bleibt die Wahrheit. Auf dem gemessenen Rechner hinkt er mit den Prozessor-Modellen 5 Sekunden und mehr hinterher und lässt die Anzeige der Aufnahme mit den Grafik-Modellen ruckeln, deshalb ist er aus; für Live-Untertitel das Plugin audio-ui nutzen.
- **iPhone.** Aufnahme, Import und Wiederherstellung funktionieren; transkribiert wird am Desktop („Transkription läuft am Desktop“).

<img src="https://git.jkaindl.de/jkaindl/protocol-droid/raw/branch/main/docs/images/meetings.png" alt="Der Tab Meetings mit drei Besprechungen, neueste zuerst: Weekly sync mit der Stufe Transcribed und den Knöpfen Transcribe again und Read transcript, Design review und ein importierter Planning workshop mit der Stufe Recorded und dem Knopf Transcribe" width="400">
<img src="https://git.jkaindl.de/jkaindl/protocol-droid/raw/branch/main/docs/images/transcript.png" alt="Das Transkript der Besprechung Weekly sync: eine Zeile je Passage mit Zeit, Person 1 oder Person 2 und Text" width="500">

## Voraussetzungen

- **Obsidian 1.15.1 oder neuer**, Desktop oder mobil (iOS). Aufnahme, Import und Wiederherstellung laufen auf beiden; Transkription und Live-Text gibt es nur am Desktop.
- **Ein Mikrofon**, das Obsidian benutzen darf. Die erste Aufnahme fragt nach der Erlaubnis.
- **Die Aufnahme ist nur auf macOS und iPhone gemessen.** Das Plugin nimmt `audio/mp4` (`.m4a`) auf und weicht auf WebM aus, wo die Plattform es nicht anbietet; auf Windows, Linux und Android sind weder die Formatwahl noch die Dauer der Datei gemessen, und Obsidian behandelt eine `.webm`-Datei als Video (Obsidian Sync überträgt sie nur, wenn die Video-Synchronisierung an ist).
- **Für die Transkription (Desktop):** ein einmaliger Download der Modelle, den du in den Einstellungen bestätigst. Das Standardmodell der Spracherkennung braucht für die Geschwindigkeit eine Grafikkarte (WebGPU); ohne sie startet das Plugin mit dem kleineren Modell `Base`. Wie viel Platz jede Modellmenge braucht, steht in den Einstellungen und in der [Referenz](https://git.jkaindl.de/jkaindl/protocol-droid/src/branch/main/docs/reference.md) (englisch).

## Installation

Protocol Droid steht noch nicht im Community-Store von Obsidian: Das ist Absicht, es wurde kein Antrag gestellt.

### Community-Plugins

Nicht verfügbar (siehe oben). Nimm einen der beiden Wege unten.

### Manuell

`main.js`, `manifest.json` und `styles.css` aus dem [letzten Release](https://git.jkaindl.de/jkaindl/protocol-droid/releases) nach `<vault>/.obsidian/plugins/protocol-droid/` kopieren und das Plugin unter *Einstellungen* → *Community-Plugins* aktivieren.

### Aus dem Quelltext

```bash
git clone https://git.jkaindl.de/jkaindl/protocol-droid
cd protocol-droid && npm install && npm run build
# main.js manifest.json styles.css → <vault>/.obsidian/plugins/protocol-droid/
```

## Verwendung

1. Klick auf das **Mikrofon-Symbol** in der Seitenleiste (Tooltip „Protocol Droid öffnen“) oder führe den Befehl „Besprechungsrekorder öffnen“ aus. Die Ansicht (*Besprechungsrekorder*) hat zwei Tabs: *Aufnahme* und *Besprechungen*.
2. Gib im Tab *Aufnahme* einen Titel ein, hake **Aufnahme angekündigt** ab, sobald alle Anwesenden von der Aufnahme wissen, und drücke **Aufnahme starten**. Erlaube das Mikrofon, wenn Obsidian fragt.
3. Behalte den Pegelbalken und die Liste *Aufnahmequalität* im Blick. **Pause** und **Fortsetzen** pausieren die Aufnahme; **Stoppen und speichern** beendet sie. Die Statusleiste zeigt „Aufnahme 12:34“, solange sie läuft; ein Klick darauf öffnet die Ansicht.
4. Nach dem Speichern öffnet **Notiz öffnen** die Besprechungsnotiz. Sie liegt in einem eigenen Ordner unter dem Aufnahmeordner, neben `aufnahme.m4a` und `aufnahme.json`.
5. Zum Importieren nimm die Befehle „Audio aus dem Vault importieren“ und „Audiodatei importieren“ oder die Knöpfe unter *Import* im Tab *Besprechungen*.
6. Lade am Desktop einmal die Modelle (*Einstellungen* → *Protocol Droid* → *Modelle* → **Fehlendes laden**), drücke dann im Tab *Besprechungen* auf **Transkribieren** oder führe in einer Besprechungsnotiz „Besprechung transkribieren“ aus. **Transkript lesen** zeigt das Ergebnis.
7. Nach einem Absturz: „Unfertige Aufnahmen wiederherstellen“ ausführen; beim Start erinnert Obsidian mit einem Hinweis daran, wenn es eine findet.

Befehle, wie sie in der Befehlspalette stehen (mit dem Präfix „Protocol Droid:“):

| Befehl | Wirkung |
|---|---|
| Aufnahme starten oder stoppen | Startet eine Aufnahme mit Titel und Ankündigung des Panels; stoppt eine laufende |
| Aufnahme pausieren oder fortsetzen | Nur angeboten, während eine Aufnahme läuft, pausiert oder unterbrochen ist |
| Besprechungsrekorder öffnen | Öffnet die Ansicht Besprechungsrekorder |
| Audio aus dem Vault importieren | Audiodatei im Vault wählen und eine Besprechung daraus machen |
| Audiodatei importieren | Audiodatei vom Gerät wählen und eine Besprechung daraus machen |
| Besprechung transkribieren | Transkribiert die geöffnete Besprechungsnotiz (nur Desktop) |
| Unfertige Aufnahmen wiederherstellen | Nur angeboten, solange eine unfertige Aufnahme existiert |

### Konfiguration

Einstellungen → Protocol Droid. Die Gruppen zur Transkription und die Modellliste gibt es nur am Desktop; auf dem iPhone enthält die Gruppe *Transkription* nur einen Hinweis, „Transkription läuft am Desktop“.

<a href="https://git.jkaindl.de/jkaindl/protocol-droid/raw/branch/main/docs/images/settings.png"><img src="https://git.jkaindl.de/jkaindl/protocol-droid/raw/branch/main/docs/images/thumbs/settings.png" width="380" alt="Der ganze Einstellungs-Tab in einem Bild: zuerst die Hilfe-Zeile, dann die Gruppen Recording, Transcription und While recording und die Modellliste mit Größe, Lizenz und Status je Modellmenge"></a><br><sub>Der ganze Tab (zum Vergrößern anklicken)</sub>

| Einstellung | Wirkung | Vorgabe |
|---|---|---|
| Aufnahmeordner | Hier entsteht je Besprechung ein Unterordner mit Audio und Notiz | `Protocol Droid` |
| Mikrofon | Von welchem Eingang aufgenommen wird; die Namen erscheinen, sobald das Mikrofon erlaubt wurde | Systemstandard |
| Bildschirm während der Aufnahme wach halten | Verhindert die Bildschirmsperre, die auf dem Telefon die Aufnahme unterbrechen würde | an |
| Mikrofon-Verarbeitung | *Aus (Rohsignal)* hält die Aufnahme roh, damit die Rauschwarnung arbeiten kann; *Vorgabe des Browsers* lässt Rauschunterdrückung und Pegelautomatik des Systems an. „Aus“ gilt nur, wenn die Sprachfindung läuft (Desktop, Modelle geladen), sonst bleibt die Browser-Verarbeitung | Aus (Rohsignal) |
| Sprache der Besprechungen | Die Sprache, in der in deinen Besprechungen gesprochen wird: Deutsch, Englisch oder *Automatisch erkennen* (langsamer und weniger zuverlässig) | Deutsch |
| Automatisch transkribieren | Startet die Transkription von selbst, wenn eine Aufnahme gespeichert oder eine Audiodatei importiert ist, sobald die Modelle geladen sind; nur am Desktop, nie während einer Aufnahme | an |
| Modell für die Spracherkennung | *Base (klein, schnell)*, *Small*, *Small (Grafikkarte)* oder *Large v3 turbo (Grafikkarte)*; größere Modelle sind genauer, brauchen aber mehr Zeit und Speicher | *Large v3 turbo (Grafikkarte)*, wenn der Rechner WebGPU meldet, sonst *Base (klein, schnell)*; beim ersten Start gewählt, gespeicherte Einstellungen bleiben |
| Sprache während der Aufnahme per Modell erkennen | Macht die Hinweise zur Aufnahmequalität zuverlässiger; setzt das geladene Sprachmodell voraus | an |
| Live-Text während der Aufnahme | Zeigt groben Text während der Besprechung; wird nicht gespeichert | aus |
| Modelle für die Transkription | Ein Knopf, der lädt, was die Transkription braucht: Laufzeit, Sprechertrennung, Sprachfindung und das gewählte Spracherkennungsmodell | nicht geladen |
| Modelle (eine Zeile je Menge) | Größe, Lizenz, Status und **Laden** / **Fortsetzen** / **Erneut versuchen** / **Abbrechen** / **Entfernen** je Menge | nicht geladen |
| Statusleiste | Blendet die Aufnahmeanzeige in der Statusleiste ein oder aus (Desktop) | an |
| Hilfe | Öffnet die Dokumentation und den Fehlermelder | |

## Kommandozeile

Das Plugin ergänzt Befehle in Obsidians Kommandozeile (sie muss in den allgemeinen Einstellungen von Obsidian eingeschaltet sein; es gibt sie seit Obsidian 1.12.2, und dieses Plugin braucht ohnehin 1.15.1). Sie laufen als `obsidian <befehl>`, arbeiten gegen die laufende Desktop-App und antworten auf Englisch. Alle **lesen nur**, außer `recover`.

| Befehl | Parameter | Was er tut |
|---|---|---|
| `protocol-droid:status` | | Nennt die Befehle, was das Plugin gerade tut (Aufnahme, Transkriptionslauf, Modell-Laden, Modelle bereit) und die wichtigen Einstellungen |
| `protocol-droid:meetings` | `stage=recorded` oder `stage=transcribed`; `limit=` (Vorgabe 20) | Die Besprechungen im Aufnahmeordner, neueste zuerst |
| `protocol-droid:unfinished` | | Sucht unterbrochene Aufnahmen, im Aufnahmeordner und in früher benutzten Ordnern |
| `protocol-droid:recover` | `dry-run` | Setzt unterbrochene Aufnahmen zusammen, verlinkt das Audio in der Besprechungsnotiz und entfernt die Journal-Stücke; `dry-run` zeigt nur, was passieren würde |
| `protocol-droid:transcript` | `path=` oder `file=` (eine Besprechungsnotiz); `limit=` (Vorgabe 50 Segmente) | Das Transkript einer Besprechung: Zeit, Person, Text. Der Befehl gibt Gesprochenes aus, also darauf achten, wohin die Ausgabe geht |

`path=` ist ein genauer Pfad ab der Vault-Wurzel, `file=` wird wie ein Wikilink aufgelöst. Für Skripte `format=json` ergänzen und in der Antwort `ok` lesen: Der Exit-Code der Obsidian-Kommandozeile ist auch bei einem Fehler 0 (`obsidian-shell run` macht daraus 20). In einem Vault, der nicht der Standard-Vault ist, wird ein Plugin-Befehl nur mit `vault=<Name>` **vor** dem Befehl gefunden; ohne antwortet die Kommandozeile `Error: Command … not found`.

```text
$ obsidian protocol-droid:meetings
4 meetings in Protocol Droid.
2026-01-03 09:30 recorded 12 min Protocol Droid/Beta/Beta.md
2026-01-02 10:00 transcribed 12 min Protocol Droid/Alpha/Alpha.md
2026-01-01 14:00 transcribed 12 min Protocol Droid/Gamma/Gamma.md
2025-12-30 08:00 transcribed 12 min Protocol Droid/Delta/Delta.md

$ obsidian protocol-droid:transcript path="Protocol Droid/Alpha/Alpha.md"
Transcript of Protocol Droid/Alpha/Alpha.md (Protocol Droid/Alpha/transkript-2.json): 3 segments.
00:00 person-1: good morning everyone
00:05 person-1: the second line
00:10 person-1: the third line

$ obsidian protocol-droid:unfinished
2 unfinished recordings found.
Protocol Droid/Crash
Older/Lost
To recover them, run protocol-droid:recover (dry-run first) or the command "Recover unfinished recordings" in the app.

$ obsidian protocol-droid:transcript path="Protocol Droid/Beta/Beta.md" format=json
{"ok":false,"error":{"code":"not-found","message":"Protocol Droid/Beta/Beta.md has no transcript","hint":"Transcribe it in the app (command \"Transcribe meeting\", desktop only)."}, …}
```

Aufnahme starten, pausieren und beenden, Import, Transkription und das Laden der Modelle bleiben in der App. Eine Aufnahme wird insbesondere nie von der Kommandozeile aus gestartet: Die Anwesenden müssen davon wissen.

## Funktionsweise

Die Aufnahme schreibt das Audio in Stücken von fünf Sekunden in einen versteckten Journalordner, während du sprichst; beim Stoppen werden die Stücke zur Audiodatei zusammengesetzt und das Journal entfernt. Stirbt Obsidian oder das Gerät dazwischen, liegen die Stücke noch auf der Platte, und „Unfertige Aufnahmen wiederherstellen“ setzt sie zusammen. Die Transkription läuft in einem Worker innerhalb von Obsidian: Sie findet Sprache (Silero), trennt die Sprecher (pyannote-Segmentierung und WeSpeaker-Embeddings) und erkennt die Worte (Whisper), schreibt dann `transkript.json` neben die Notiz und trägt einen Link und `pd_stage: transcribed` in die Notiz ein. Das Warum und die Einzelheiten stehen in der [Erklärung](https://git.jkaindl.de/jkaindl/protocol-droid/src/branch/main/docs/explanation.md) (englisch); Architekturhinweise für Mitwirkende in [`AGENTS.md`](AGENTS.md).

### Modelle und Lizenzen

Die Modelle werden einmal aus den Releases dieses Plugins auf git.jkaindl.de geladen, nachdem du bestätigt hast, und liegen im eigenen Cache von Obsidian außerhalb des Vaults (nie synchronisiert). Sonst greift das Plugin nicht aufs Netz zu; ein Netzwächter im Worker sperrt alles andere (gemessen im echten Renderer).

| Menge | Wofür | Lizenz |
|---|---|---|
| runtime | ONNX-Laufzeit in einem Worker (`@huggingface/transformers`, `onnxruntime-web`) | AGPL-3.0-or-later (bündelt Apache-2.0- und MIT-Teile) |
| diarization | Sprechertrennung: `pyannote-segmentation-3.0` (MIT), WeSpeaker ResNet34-LM | MIT, **CC BY 4.0** |
| vad | Silero VAD v5 | MIT |
| asr-* | Whisper `base`, `small`, `large-v3-turbo` (ONNX-Konvertierungen von `onnx-community`) | MIT (OpenAI Whisper) |

**Namensnennung:** enthält das Sprechermodell WeSpeaker ResNet34-LM (CC BY 4.0).

### Gemessene Geschwindigkeit

Vorgaben (auf einer Maschine gemessen, dem M5; der M1 ist noch zu messen): mit WebGPU `large-v3-turbo`, sonst `base`. Eine 60-Minuten-Besprechung brauchte etwa 9 Minuten, eine 90-Minuten-Besprechung etwa 14 Minuten, der Spitzenspeicher lag bei etwa 4 GB. Aufnahmen über 90 Minuten lehnt das Plugin mit einem Hinweis ab (die längste gemessene Länge). Die Qualität des Transkripts bei echten Besprechungen wird schlechter sein als auf dem synthetischen Testkorpus.

### Sync

Obsidian Sync überträgt Audiodateien nur, wenn du auf beiden Geräten die Option für Audiodateien einschaltest (Einstellungen → Sync → Selective sync, in der englischen Oberfläche „Sync audio“). Aufnahmen vom iPhone kommen am Desktop als `.m4a` an und lassen sich dort transkribieren. Dass die `.m4a` wirklich ankommt, ist noch nicht durch eine Wiederholungsaufnahme am iPhone bestätigt.

## Dokumentation

Die Dokumentation ist englisch.

- [Dokumentation](https://git.jkaindl.de/jkaindl/protocol-droid/src/branch/main/docs/README.md) — Einstieg, nach Diátaxis gegliedert.
- [Erste Schritte](https://git.jkaindl.de/jkaindl/protocol-droid/src/branch/main/docs/README.md#getting-started) — von der Installation zur ersten Aufnahme und zum ersten Transkript.
- [Fehlerbehebung](https://git.jkaindl.de/jkaindl/protocol-droid/src/branch/main/docs/README.md#troubleshooting) — wenn etwas nicht klappt: die genauen Meldungen, Ursachen und Abhilfen; am Ende steht, wo es Hilfe gibt.

## Mitwirken

Issues und Pull Requests auf [git.jkaindl.de](https://git.jkaindl.de/jkaindl/protocol-droid). `npm run gate` lintet, prüft Typen, testet, baut und verifiziert das Modell-Manifest; vor jedem Commit ausführen. Messungen laufen in einer zweiten Obsidian-Instanz (`npm run smoke:gui`, siehe `scripts/`). Der Testkorpus für die Messungen ist synthetisch, montiert aus einzelnen Äußerungen von [VoxPopuli](https://huggingface.co/datasets/facebook/voxpopuli) (CC0); `tools/corpus/` baut ihn neu. Beiträge laufen unter der [CLA](CLA.md); die Arbeitskonventionen stehen in [`AGENTS.md`](AGENTS.md).

## Lizenz

- **Code:** AGPL-3.0-or-later ([`LICENSE`](LICENSE); Dual-License-Option in [`LICENSING.md`](LICENSING.md)).
- **Doku/Texte:** CC BY-SA 4.0 ([`LICENSE-DOCS`](LICENSE-DOCS)).

Copyright © 2026 Johannes Kaindl.
