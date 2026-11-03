# Prüfkorpus v1 (tools/corpus)

Synthetische Gespräche für die Messungen von Protocol Droid Plan 2 (Sprechertrennung, Spracherkennung, Live-Text, Kalibrierung der Qualitätsanzeige). Das Repo enthält kein Audio und keine Stimmen Dritter, nur Rezept und Generator.

## Quelle und Lizenz

Einzeln gesprochene Äußerungen aus `facebook/voxpopuli` (Plenarsitzungen des Europäischen Parlaments), Lizenz CC0-1.0, Revision gepinnt in `recipe-v1.json`. Der Generator liest nur Sprecher mit bekannter `speaker_id`.

## Aufruf

```bash
uv run tools/corpus/make_corpus.py            # alle Gespräche
uv run tools/corpus/make_corpus.py --nur K1,L1
```

Ablage: `$PD_CORPUS_DIR` (Vorgabe `~/.cache/protocol-droid-corpus/v1/`), Quelldateien unter `$PD_CORPUS_SRC` (Vorgabe `~/.cache/protocol-droid-corpus/src/`, gut 5 GB, werden beim ersten Lauf geladen). Je Gespräch `<id>.wav` (16 kHz, mono, 16 bit) und `<id>.truth.json`, dazu `SHA256SUMS`. Gleiche Quelle und gleiches Rezept ergeben byte-gleiche Dateien (Seeds).

## Inhalt

Die Tabelle steht im Messvertrag des Plans (K1 bis K6, L1, C30 bis C5) und in `recipe-v1.json`. Der erreichte Überlappungsanteil, die Sprechzeit und die Zahl der Wiederverwendungen stehen je Gespräch in `meta` der Wahrheitsdatei. Wiederverwendung von Äußerungen gibt es nur in K5 und K6, deren Text nicht bewertet wird.

## Wahrheitsdatei

`{ id, lang, durationSec, speakers, segments: [{ start, end, speaker, text, utteranceId }], meta }`, Zeiten in Sekunden. Die Segmentgrenzen sind die Grenzen der Äußerungen; die Bewertung nimmt deshalb einen Kragen von 250 ms um jede Grenze heraus (Kit-Baustein `diarization-score`).
