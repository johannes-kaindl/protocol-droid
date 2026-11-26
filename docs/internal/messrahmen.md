# Messrahmen: synthetischer Stundentest

Zweck: Ein wiederholbarer Lauf misst an einem erzeugten Gespräch von rund einer Stunde mit zwei Stimmen die Wortfehlerquote und die Sprecherzuordnung des Transkripts gegen den bekannten Text, einmal über den Datei-Import am Mac und einmal über eine Aufnahme am iPhone, die über das Kabel gesteuert wird. Er ersetzt den Realtest mit eigener Stimme nicht ganz (siehe Grenzen), sammelt aber mehr und vergleichbare Daten. Entstanden in Welle 38 (2026-11-25); Spec und Stand im Coding-Cockpit, Task „Synthetischer Stundentest“.

## Bausteine

| Datei | Aufgabe |
|---|---|
| `tests/fixtures/stundentest/gespraech.txt` | Gespräch ST1: zwei erfundene Personen (Vorstandssitzung eines erfundenen Vereins), 240 Abschnitte, 8.335 Wörter nach Normalisierung, ohne Ziffern und Bindestriche |
| `tests/fixtures/stundentest/ST1.truth.json` | Wahrheit mit geplanten Zeiten (2,5 Wörter je Sekunde, 0,6 s Pause, 58 min), Format der Korpus-Wahrheit (`id`, `lang`, `durationSec`, `speakers`, `segments`) |
| `scripts/stundentest/wahrheit.ts` | Gesprächstext → Wahrheit; ein Test hält Text und Wahrheit gleich |
| `scripts/stundentest/bewertung.ts` | Rechner: WER, Sprecherzuordnung, Prüfer mit Schwellen, Kontrollproben, Tabelle |
| `scripts/stundentest/attrappe.ts` | Attrappen-Transkripte `exakt`, `falsch`, `leer` im Format `transkript.json` für den Trockenlauf |
| `scripts/stundentest/cli.ts`, `stundentest.sh` | Befehlszeile: `wahrheit`, `attrappen`, `rechne`, `trocken` |
| `scripts/stundentest/synthese.py` | Sprachsynthese, schreibt `ST1.wav` (16 kHz), `ST1-24k.wav`, die Wahrheit mit gemessenen Zeiten und `synthese.json` mit Repo, Commit und Tupel der Stimme (PROF-MEDIA-02). Vorgabe `--quelle voicelab`: die synthetischen Personas Lilith (S1) und Constantin (S2) kommen vom Dienst voicelab, je Figur ein Auftrag mit allen Abschnitten (die Erzeugung ist stochastisch), geschnitten an den `progress`-Ereignissen und der Stückelung, die voicelab selbst rechnet; `--quelle customvoice` spricht mit den festen Stimmen serena und ryan (Basislauf 2026-11-26, Johannes: klingen deutlich asiatisch); `--attrappe` erzeugt Töne statt Sprache |
| `scripts/stundentest/tempo.ts` | `stundentest.sh tempo --ordner <d> --faktor <x>` oder `--ziel-wpm <n>` (Faktor = Ziel geteilt durch die Wörter je Minute der Fassung 1,0): bringt `ST1.wav` und `ST1-24k.wav` mit ffmpeg `atempo` (Tonhöhe bleibt) auf ein Tempo und teilt die Zeiten der Wahrheit durch den Faktor; Ausgang ist immer die Fassung 1,0 (`ST1-x1.0.wav`, `ST1-24k-x1.0.wav`, `ST1.truth-x1.0.json`), ein zweiter Aufruf rechnet nicht doppelt; prüft Dauer gegen Faktor und letzte Endzeit gegen Dateidauer, stempelt `meta.tempo` und `synthese.json` (Wörter je Minute vorher und nachher) |
| `scripts/stundentest/import-lauf.ts` | Läufer für den Datei-Import gegen eine Zweitinstanz (`npm run stundentest:import` über `messlauf.sh`, `RUNNER=stundentest:import`) |
| `scripts/stundentest/iphone-aufnahme.mjs` | Steuerung der Aufnahme am iPhone über `ios_webkit_debug_proxy`: Gerätename prüfen, starten, alle paar Sekunden mitschreiben, stoppen, Ankunft am Mac mit `ffprobe` prüfen |

## Maße

- **Wortfehlerquote (WER):** Levenshtein-Abstand der normalisierten Wortfolgen (klein, Satzzeichen weg, wie `scripts/wer.ts`) geteilt durch die Wörter der Wahrheit; ersetzt, eingefügt und gelöscht stehen einzeln in der Tabelle.
- **Sprecherzuordnung (alle Wörter):** Anteil der Wörter der Wahrheit, deren ausgerichtetes Wort im Transkript den richtigen Sprecher trägt, nach optimaler Eins-zu-eins-Zuordnung der Bezeichnungen (`person-1` … zu `S1`, `S2`). Gerechnet mit `speakerTimeAccuracy` aus code-kit auf einer Wortachse (ein Wort eine Zelle, kein Kragen), also mit derselben Zuordnung wie die Sprechzeit-Trefferquote des Messtreibers. Ein gelöschtes Wort oder eines ohne Sprecher zählt als falsch.
- **Sprecherzuordnung (erkannte Wörter):** dieselben richtigen Wörter geteilt durch die ausgerichteten Wörter mit Sprecher; trennt Erkennungs- von Zuordnungsfehlern.
- **Prüfer:** bestanden, wenn WER ≤ 0,20 und Sprecherzuordnung ≥ 0,85 (vorläufig: die WER-Schwelle liegt knapp über der Stufe-1-Messung von `asr-base` auf K1, 0,195; die Sprecherschwelle ist die des Messvertrags Plan 2). Andere Schwellen mit `--wer-max` und `--sprecher-min`.
- **Kontrollproben vor jeder Auswertung (CORE-TEST-20):** Wahrheit gegen sich selbst ergibt WER 0 und 1; vertauschte Namen 1; alles einem Sprecher genau den Wortanteil des häufigsten (unabhängig gezählt); zufällige Sprecher je Abschnitt unter 0,7. Schlägt eine fehl, bricht `rechne` mit Exit 2 ab.
- **iPhone:** Start ohne Fingertipp ja oder nein, Zustand, Zeit, Pegel, Bytes im Besprechungsordner und JS-Speicher (nur, wenn WebKit ihn zeigt) je Takt; Speicherdauer nach dem Stopp; Ankunft am Mac (Größe gleich der am Gerät), Dauer laut `ffprobe` mindestens die angezeigte Aufnahmezeit minus 0,5 s.

## Aufruf

```bash
scripts/stundentest/stundentest.sh trocken                     # Gegenprobe ohne Modell
scripts/stundentest/stundentest.sh wahrheit                    # Wahrheit nach einer Änderung am Gesprächstext neu bauen
scripts/stundentest/stundentest.sh rechne --wahrheit <ST1.truth.json> --transkript import=<transkript.json> --transkript iphone=<transkript.json> --aus <tabelle.md> --json <ergebnis.json>
python3 scripts/stundentest/synthese.py --aus <ordner> --attrappe --nur 8      # Trockenlauf der Synthese
```

Die voicelab-Quelle ist ohne Modell gegen den Attrappen-Dienst von voicelab (zwei Ton-Stimmen, Länge je Stück aus dem Text) geprüft (2026-11-26): alle zwölf Abschnitte von `--nur 12` haben die nachgerechnete Länge (Abweichung höchstens 0,1 ms) und den Grundton ihrer Figur; mit der Satz- statt der Absatzpause als Schnitt fallen zehn von zwölf durch (0,45 s).

Der Modell-Lauf (Synthese, Import), der hörbare Stundenlauf am iPhone und ihre Startskripte stehen im Brief der Modell-Runde und in der Handover-Note des Cockpits, nicht hier. Für den hörbaren Lauf wird `ST1-24k.wav` über die Mac-Lautsprecher abgespielt; die Wahrheit ist dieselbe, ihre Zeiten verschieben sich nur um den Startversatz, und WER und Sprecherzuordnung hängen nicht an den Zeiten.

## Trockenlauf (gemessen 2026-11-25)

| Lauf | WER | ersetzt · eingefügt · gelöscht | Sprecher (alle Wörter) | Urteil |
|---|---:|---|---:|---|
| attrappe-exakt | 0,0000 | 0 · 0 · 0 | 100,0 % | bestanden |
| attrappe-falsch | 0,2499 | 2083 · 0 · 0 | 77,9 % | nicht bestanden (beide Schwellen) |
| attrappe-leer | 1,0000 | 0 · 0 · 8335 | 0,0 % | nicht bestanden |

Erwartet waren genau diese Zahlen (jedes vierte Wort ersetzt, jeder vierte Abschnitt umgedreht, unabhängig gezählt); `tests/scripts/stundentest.test.ts` hält beide Richtungen fest. Mutationsprobe: ohne Zählung der Ersetzungen und mit Hypothesen- statt Wahrheitsindex fällt je mindestens ein Test.

## Grenzen

- Keine echte Stimme und kein echter Raum: zwei synthetische Stimmen aus einem Modell, das Deutsch nicht als Schwerpunkt hat; Fehler der Synthese (verschluckte oder erfundene Wörter) erscheinen als Fehler der Erkennung. Ein Abhören von Stichproben gehört zum Modell-Lauf.
- Keine Überlappung, keine Zwischenrufe, gleichmäßige Pausen; die Sprechertrennung hat es leichter als in einer echten Sitzung.
- Keine Störungen wie Anruf oder App-Wechsel im Stundenlauf; dafür ist ein kurzer zweiter Lauf mit App-Wechsel vorgesehen (Handover).
- Normalisierung ohne Zahlwörter: der Text enthält keine Ziffern; schreibt die Erkennung ein Zahlwort als Ziffer, zählt das als Fehler.
- Die Ausrichtung braucht ein Byte je Zelle (8.335 Wörter: rund 70 MB); über 225 Mio. Zellen bricht sie ab.
- `iphone-aufnahme.mjs` und `import-lauf.ts` sind ohne Gerät und ohne Modell nur bis zu ihren Vorprüfungen gelaufen (kein Gerät „iPhone JK“: Exit 3; Port 9222 und fehlende Argumente: Abbruch); der erste echte Lauf misst sie mit.
