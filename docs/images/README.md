# Aufnahme-Vertrag — README-Bilder

Was jedes Bild zeigen **muss**, damit es seinen Platz in der README verdient. Der Vertrag steht vor der Aufnahme fest; ein Bild, das ihn nicht erfüllt, wird neu aufgenommen oder fällt mit Begründung heraus.

Erzeugt von `scripts/shots.ts` (`npm run shots`), geprüft von `npm run shots:check` gegen den workspace-weiten Bild-Standard.

## Bilder

| Datei | Klasse | referenziert von | muss zeigen |
|---|---|---|---|
| `hero.png` | hero (820) | README-Kopf, beide Sprachen | Das ganze Fenster mitten in einer Aufnahme: links der Datei-Explorer mit dem Ordner „Protocol Droid“, in der Mitte eine Notiz, rechts der Tab *Recording* mit Titel „Weekly sync“, laufender Zeit, bewegtem Pegel und „No issues detected.“ unter *Recording quality*. Das Versprechen in einem Bild: die Aufnahme läuft, und du siehst sofort, ob sie taugt. |
| `meetings.png` | feature (820) | „Features“ | Den Tab *Meetings* mit drei Besprechungen, neueste zuerst: eine mit Stufe *Transcribed* (Knöpfe *Transcribe again* und *Read transcript*), eine *Recorded* und eine importierte *Recorded* (Knopf *Transcribe*), jeweils mit Dauer. Darüber der Import und der Hinweis, dass die Modelle noch fehlen (Auslieferungszustand). |
| `transcript.png` | feature (820) | „Features“ | Das gelesene Transkript von „Weekly sync“: eine Zeile je Passage mit Zeit, *Person 1* / *Person 2* und Text. |
| `settings.png` | detail (380, verlinkt auf Vollauflösung) | „Settings“ | Den Einstellungs-Tab im Auslieferungszustand: Hilfe-Zeile zuerst, Aufnahme, Mikrofon, Transkription und die Zeilen unter *Models* mit Größe, Lizenz und Status. |

## Fixture

`fixtures/vault/` ist der Vault des GUI-Smoke und zugleich Grundlage dieser Aufnahmen. Die Schau-Daten (drei Besprechungen, eine Notiz) stehen als Konstanten in `scripts/shots.ts` (`BESPRECHUNGEN`, `DIALOG`) und werden zur Laufzeit geschrieben: so bleibt die Zählung des Smoke unberührt. Das Transkript ist von Hand gebaut, **keine Modellausgabe**; die Bilder zeigen die Oberfläche, nicht die Erkennungsqualität (die steht in `docs/internal/decisions.md`).

Das Mikrofon des Hero ist die Datei `fixtures/smoke/signal.wav` (künstliches Mikrofon der Zweitinstanz, `npm run fixture:smoke`).

**Alle Inhalte sind generisch und englisch.** Keine echten Personen, Firmen oder Zahlen. `README.md` ist die kanonische Fassung, `README.de.md` bettet dieselben Bilder ein.

## Reproduktion

```bash
npm run build
npm run shots -- --setup        # Staging-Vault aus dem Fixture bauen
# Zweitinstanz mit eigenem Profil, Port und künstlichem Mikrofon starten (Rezept im Kopf von scripts/shots.ts)
npm run shots -- --port <Port>  # alle Bilder in einem Lauf
npm run shots:check             # Bild-Standard
```
