# Entscheidungen (Warum)

Das Warum zu Entscheidungen, die der Code nicht erklärt. Aufbau und Befehle stehen in `AGENTS.md`.

## Plan 2, Aufgabe 3: Modell-Laufzeit im Worker (2026-11-03)

Alle Modelle (Sprechertrennung, später Spracherkennung und Sprachaktivität) laufen in genau einem Web-Worker über `@huggingface/transformers`, exakt gepinnt auf 4.3.2. Es gibt eine ONNX Runtime und keinen zweiten Stack. Die Alternative 3.8.1 ist in `voice-scribe` im selben Renderer erprobt, hängt aber an einer ORT-Entwicklerversion von April 2025 mit älterem protobufjs; 4.3.2 ist aktuell und hat bei `npm audit --omit=dev` keine Befunde. Trägt der Worker im Renderer nicht, ist 3.8.1 der Rückfall.

Worker-Bundle, ORT-WASM und Modelle sind Release-Assets des Forgejo-Releases `ASSET_RELEASE`, nie Teil von `main.js` (5-MB-Grenze des Stores, `check:bundle`). Das Plugin lädt sie erst nach Klick, über `requestUrl`, legt sie im Cache API des Electron-Profils ab (außerhalb des Vaults) und prüft jede Datei vor dem Start gegen die in `main.js` eingebettete SHA-256.

Der Worker hat kein Netz. `network-guard-install` ist sein erster Import und ersetzt `fetch`, `XMLHttpRequest`, `WebSocket`, `EventSource`, `WebTransport`, `Worker`, `SharedWorker` und `importScripts` durch Fehler und sperrt die Node-Zugänge des Electron-Workers (`require` wirft, `process` und `module` sind weg; ein Worker im Obsidian-Renderer hat sonst Node, gemessen im Review P1). Dynamisches `import()` lässt sich nicht sperren; das deckt das Chromium-Net-Log ab. Die Modelle kommen aus einem Speicher-Cache, den der Host nach der Prüfsumme füllt (`env.customCache`, `env.remoteHost` auf einen `.invalid`-Host); `env.allowRemoteModels` bleibt wahr, weil transformers.js „lokal und remote aus“ als Konfigurationsfehler wirft. Gemessen wird das Netz nicht im Test, sondern im echten Chromium der Zweitinstanz mit einem CDP-Protokoll über alle Worker-Sitzungen, samt Kontrolle, dass das Protokoll eine Worker-Anfrage überhaupt sieht (`scripts/messung.ts`, Modus `ladeprobe`, 8 von 8, 2026-11-03).

Zwei Fallen, beide am 2026-11-03 gemessen. Erstens trägt der Electron-Worker ein `process`-Objekt; transformers.js hält sich dann für Node und lässt `env.backends.onnx` leer („onnx wasm backend missing“). Das Worker-Bundle definiert deshalb den freien Bezeichner `process` weg, nicht nur `globalThis.process`. Zweitens trägt transformers.js als Vorgabe einen jsDelivr-Pfad für die ORT-Dateien ein; der Worker setzt `wasmPaths` auf `undefined` und übergibt `wasmBinary`, ORT nutzt dann die im Bundle eingebettete Fabrik.

Sicherheitsstand der Laufzeit: `npm audit --omit=dev` meldet 0 Schwachstellen; `onnxruntime-web` 1.31.0-dev.20260914 zieht `protobufjs` 7.6.6, damit liegt es über der Version, die die Lücke aus der Spec (§13, Etappe 0) betraf. Bei jeder ORT-Version erneut prüfen (`npm ls protobufjs onnxruntime-web`).

Das Kit-Pin steht vorläufig auf dem Commit `7867674` von code-kit (Module `asset-store`, `diarization`, `diarization-score`, `decode-audio`), bis der Tag gesetzt ist; die Stempelzeilen der vendorten Dateien nennen bis dahin „0.47.0“.

## Sicherheitsreview P1 der Aufgabe 3 (2026-11-03)

Ein unabhängiger Opus-Prüfer fand nach Diff und eigener Messung im echten Chromium 0 kritische, 4 wichtige und 7 geringe Befunde (Bericht im Ledger, `p1-review.md`). Behoben: Die Prüfung las andere Bytes als die Verwendung (jetzt `AssetStore.getVerified`, der Host nutzt genau die geprüften Puffer); gleichzeitige Downloads legten ungeprüfte Bytes ab (jetzt eine Übertragung je Schlüssel und Prüfsumme nach dem Ablegen; eine abweichende Datei wird entfernt); ein verfälschter Eintrag blieb „vollständig“ (der Host entfernt ihn, der nächste Klick lädt neu); der Worker hatte Node (gesperrt, in der Ladeprobe von innen gemessen); die Netz-Messung erkennt den pd-worker jetzt eindeutig am Namen; `assetBaseUrl` gilt nur für Loopback; die SHA-256 der Modelle sind schon beim Erstbezug gepinnt; der Build bricht ab, wenn der Netz-Wächter nicht vor `globalThis.fetch` im Bundle steht; `dispose()` während `ensure()` startet keinen Worker mehr.

Bewusst offen (G6): `requestUrl` lässt sich weder abbrechen noch begrenzen; ein Abbruch wirkt zwischen den Dateien, die laufende Übertragung (bis 27 MB) endet im Hintergrund. Bei den großen ASR-Modellen (Aufgabe 9) erneut ansehen.

Als Beleg für „nur nach Klick, nur vom Release“ gilt das Chromium-Net-Log (`EXTRA_ARGS="--log-net-log=<datei>"`), weil nur es auch `requestUrl` sieht; das CDP-Protokoll belegt die Zuordnung zum Worker. Ladeprobe nach den Korrekturen: 10 von 10, Net-Log ohne jsDelivr, Hugging Face, unpkg und `.invalid`.

## Plan 2, Aufgabe 4: Sprechertrennung gemessen, Vorgabe vorläufig (2026-11-03)

Gemessen auf dem M5 mit dem Treiber `scripts/messung.ts` (Messvertrag im Wortlaut im Kopf der Datei, Plugin-Stand `69ed2ff`, 22 gültige Läufe, Rohdaten und Gültigkeitsfelder je Lauf als JSON im Messordner, Bericht mit Tabelle im Cockpit-Log `2026-11-03-messung-sprechertrennung`). Die Sprechzeit-Genauigkeit liegt in allen vier Konfigurationen (Schritt 1,0 oder 2,5 s, WeSpeaker auf wasm oder webgpu) zwischen 0,94 und 0,98 und damit deutlich über der Auslöseschwelle von 0,85; die Sprecherzahl stimmt bis auf K4 bei Schritt 1,0 (vier statt drei, kaum Quotenverlust).

Die Zeit hängt fast allein an den Embeddings und am Gerät: K5 (eine Stunde Audio) braucht auf dem M5 2,2 min (Schritt 2,5, webgpu), 4,4 min (1,0, webgpu), 21,7 min (2,5, wasm) und 48,7 min (1,0, wasm). K6 (90 Minuten, fünf Sprecher) lief mit webgpu ohne Absturz (2,7 und 6,6 min); K6 mit wasm ist verschoben und steht als Punkt in der M1-Task.

Die Vorgabe `DEFAULT_DIARIZE` ist Schritt 2,5 s mit Embeddings auf webgpu: die schnellste Konfiguration, die auf dem M5 alle Auslöser erfüllt. Sie ist **vorläufig**, weil der Messvertrag „auf beiden Geräten“ verlangt und der M1 nicht gemessen ist (keine Claude-Session auf dem M1; Johannes wählte „Ohne M1 weitermachen“). Das Urteil „trägt“ gilt damit nur für den M5; die M1-Messung ist eine offene Task im Cockpit. Ein Rückfall auf wasm ist auf dem M5 für Schritt 2,5 mit 21,7 min noch deutlich unter der Grenze, für Schritt 1,0 mit 48,7 min knapp.

Der Korpus ist leichter als echte Besprechungen (synthetisch montierte Einzelaufnahmen, Überlappung höchstens 4,6 %, Pegelunterschied bis 9 dB, stationäres Rauschen), die Messung hat n = 1 je Lauf und keine Streuung für die Zeit, und das Maß wertet keine Falschalarme; die Quote gilt als Obergrenze für echte Gespräche. Ein unabhängiger Prüfer (P2, Bericht im Ledger `p2-review.md`) fand keine kritischen Fehler; geringe Befunde stehen im Ledger.

Der erste Zusatzlauf mit vorgegebener Sprecherzahl lieferte 0,30 bis 0,45 und deckte einen Fehler in `clusterEmbeddings` auf (erzwungenes k beließ Ausreißer-Cluster und verschmolz echte Sprecher); behoben in code-kit `d4dec51`, mit dem Kit-Release nach Aufgabe 6 ausgeliefert. Die Wiederholung (Stand `8ff8048`, 2.5-webgpu) bestätigt den Fix am echten Embedding: K1 bis K6 mit vorgegebener Sprecherzahl 0,942 bis 0,977 und richtiger Sprecherzahl, also dieselben Werte wie ohne Vorgabe; die Vorgabe bringt auf diesem Korpus keinen Gewinn.

## Plan 2, Aufgabe 7: Kit 0.49.0, Aufnahmeprotokoll, Reste aus Plan 1 und 1b (2026-11-03)

Das Kit-Pin steht auf dem Tag code-kit 0.49.0 (statt der vorläufigen Commits); die Laufzeit-Assets blieben byte-gleich, `check:manifest` bestätigt es. Der Rekorder bekommt `mimePreference` (`audio/mp4` zuerst) und 48 kbit/s über Optionen des Bausteins; die Wrapper-Klasse `preferMp4` in `main.ts` entfällt.

`aufnahme.json` im Besprechungsordner (Schema `protocol-droid/recording`, Version 1) trägt Segmente (Dateiname, Mime, Bytes) und Journal-Ereignisse; die Sitzung schreibt sie vor dem Zusammensetzen aus dem Manifest des Journals (danach ist das Journal weg), die Wiederherstellung aus dem Manifest vor `recoverJournal` plus den Ergebnissen. Eine vorhandene Datei bleibt unverändert; scheitert das Schreiben, wird trotzdem zusammengesetzt und die Meldung `log-write-failed` sagt es. Stufe 1 liest die Audiodateien künftig darüber (Plan 2, Review Focus 5).

Die Uhrzeit `end` im Frontmatter wird beim Ändern als Text in Anführungszeichen geschrieben. Gemessen an Obsidian 1.15.0 (`app.js` enthält den YAML-1.1-Int-Typ mit Sexagesimal-Regex): ein unquotetes `14:55` läse Obsidian als Zahl 895. Das Anlegen über `processFrontMatter` quotet selbst, der Serializer des Kits für das Ändern nicht; `toPatchSet` setzt die Anführungszeichen. Der Test aus Plan 1, der `end: 14:55` unquotet festhielt, pinnte diesen Fehler und wurde geändert.

Ungültige Zeichen im Besprechungstitel werden zu Leerzeichen (`onInvalid: "space"`, Kit 0.49.0), statt `_` zu hinterlassen; bleibt nichts übrig, heißt die Besprechung `Besprechung`. Die Notiz hängt in der Sitzung an einem Verweis (`NoteRef.path()` liest den Pfad der Datei beim Gebrauch), nicht an dem Pfad vom Anlegen. Ordner, in denen eine Aufnahme begann und die vom eingestellten abweichen, merkt `data.json` (`knownRoots`), damit eine offene Aufnahme nach einem Ordnerwechsel auffindbar bleibt; die Wiederherstellung vergisst gemerkte Ordner ohne Offenes.


## Plan 2, Aufgabe 9: Spracherkennung gemessen, Vorgaben vorläufig (2026-11-03)

Gemessen auf dem M5 (Matrix K1, danach volle Stufe 1 auf K5 und K6); Bericht im Coding-Cockpit (`_Log/2026-11-03-messung-stufe-1`). M1 nicht gemessen („Ohne M1 weitermachen“, Johannes), deshalb sind alle Vorgaben vorläufig und stehen in der M1-Task.

`DEFAULT_ASR_MODEL` = `asr-large-v3-turbo` (webgpu): niedrigste WER der Matrix (0,106 auf K1) bei Echtzeitfaktor 0,12; K5 braucht in der vollen Stufe 1 9,0 min, K6 13,7 min, Spitze netto 3,9 GB, kein Absturz. Ohne `navigator.gpu` gilt `asr-base` (wasm, WER 0,195, Echtzeitfaktor 0,25): niedrigste WER unter den wasm-Mengen, bei denen K5 sicher unter 60 min bleibt (`asr-small`/wasm läge bei Echtzeitfaktor 0,86 knapp darunter und hatte auf K1 die höhere WER, n=1). Gewählt wird beim ersten Start (`defaultAsrModel`), gespeicherte Einstellungen bleiben; `navigator.gpu` zeigt nur, dass die Schnittstelle da ist, nicht dass ein Adapter bereitsteht (Rückfall dann über die Fehlermeldung des Workers).

`MAX_STAGE1_MIN` = 90: die längste gemessene Dauer ohne Absturz (K6). Der Startwert 120 war eine Annahme. Der Spitzenspeicher wächst mit der Länge (K5 3,4 GB, K6 3,9 GB netto); eine Hochrechnung auf 120 min (rund 4,4 GB) ersetzt keine Messung. Anheben erst nach einem Lauf mit 120 min auf beiden Geräten.

Offen und in Tasks: ASR-Fortschritt (`chunk_callback` meldet in transformers.js 4.3.2 nichts), M1-Messung der ASR-Matrix und der vollen Stufe 1.

## Plan 2, Aufgabe 10: Mikrofon-Verarbeitung wird für Besprechungen ausgeschaltet (2026-11-03)

Gemessen auf dem M5 mit künstlichem Mikrofon und Silero-VAD (Modus `mikrofon`, C10 und C20, je Browser-Verarbeitung und aus; Zahlen im Nachtrag des Kalibrierberichts im Cockpit). Die feste Regel des Plans schaltet die Verarbeitung aus, wenn `noisy` mit ihr auf C10 unter 50 % und ohne sie mindestens 80 % der Sprechzeit meldet: gemessen sind 0 % und 96 %. `DEFAULT_MIC_PROCESSING` ist deshalb `off`. Grund im Zahlenbild: Chromiums Rauschunterdrückung hebt den gemessenen Abstand von 10 auf 28 dB (C20: von 19 auf 38 dB), die Warnung „Aufnahme ist zu laut“ kann dann nie ausschlagen; Stufe 1 (Spracherkennung) bleibt gegen das Rauschen robust (K5/K6 mit 20 und 15 dB: WER 0,146 und 0,132). Auf C20 meldet `noisy` ohne Verarbeitung 9 % statt höchstens 5 % (Task im Cockpit).

Berichtigung: Ein erster Durchlauf am selben Tag zeigte 9 % (ohne Verarbeitung) und schloss daraus, dass die Silero-Kalibrierung nicht trägt und die Verarbeitung bleibt. Er lief aber ohne Modell-VAD: `main.ts` gab dem Rekorder weder `createWorkletModuleUrl` noch `AudioWorkletNodeCtor`, der PCM-Abgriff meldete still „no AudioWorklet support“ (`1267afe` behebt es; die Sitzung meldet den Ausfall seitdem über `onPcmUnavailable` an den Live-Text, `tests/main.test.ts` sichert die Verdrahtung, der Treiber prüft die Ankunft der Blöcke). Lehre: ein Messmodus, dessen Pfad ohne Eingang still auf einen Ersatzpfad (Energie-Gate) zurückfällt, braucht eine Kontrollprobe, dass der gemeinte Pfad lief (CORE-TEST-08).

## Plan 2, Aufgabe 11: Live-Text trägt auf dem M5 mit keinem Modell, `liveText` ist aus (2026-11-03)

Gemessen auf dem M5 (L1, vier Live-Modelle; Bericht im Cockpit `_Log/2026-11-03-messung-live-text`). Der Vertrag (P90 der Verzögerung höchstens 3,0 s, keine Aussetzer) wird von keinem Modell erfüllt: `asr-base`/wasm hat P90 4,93 s, `asr-small`/wasm 14,69 s; die webgpu-Modelle haben P90 2,18 bis 2,43 s, aber die Qualitätsmeldungen der Aufnahme reißen während der GPU-Arbeit ab (934 und 949 ms gegen 500 ms). Nach der festen Regel („erfüllt keins, ist `liveText` auf dieser Geräteklasse aus, die Hilfe-Zeile nennt `audio-ui`“) ist `liveText` standardmäßig aus; `liveModel` bleibt `asr-base`, wer den Schalter einschaltet, bekommt ein grobes Bild (die Hilfe-Zeile sagt es). Nur M5 gemessen, M1 ungemessen (die M1-Task führt es).

Berichtigung: Der erste Durchlauf meldete 0,74 s und „wasm trägt“; der Prüfer P5 fand den Fehler: die Audio-Uhr des Workers (`readyAudioSec`) zählt nur verarbeitete Samples und steht still, solange die wasm-Erkennung den Worker blockiert. Gemessen wird seit `443cf0b` auf der Audio-Uhr des Renderers (`arrivedSec`, an den Worker gelieferte Samples / 16000); die Worker-Uhr bleibt Vergleichswert. Eine Vertragsformulierung „Audio-Uhr des Workers“ ist damit durch „Audio-Uhr der Aufnahme (an den Worker gelieferte Samples)“ ersetzt, weil nur sie den Rückstand sieht.

Weg, den Live-Text tragen zu lassen, wenn er gewünscht ist: webgpu mit gedrosselter Arbeit (die Verzögerung stimmt schon); der Wiederholungswächter gegen Whisper-Schleifen verbessert die WER (Cockpit-Task). Fund beim Messen: Der Rekorder bekam in `main.ts` keinen Worklet-Weg, der PCM-Abgriff meldete still „no AudioWorklet support“ (siehe Aufgabe 10, Berichtigung); seit `1267afe` melden `onPcmUnavailable` und das Panel den Grund („Live-Text nicht verfügbar: …“).


## Plan 2, Aufgabe 13: GUI-Smoke, Schluss-Review, Befunde (2026-11-03)

Der GUI-Smoke fährt Plan 2 gegen eine Zweitinstanz (Obsidian 1.15.0, M5): Import über das echte Auswahlfenster, Stufe 1 mit `asr-base` an einem 150-s-Ausschnitt aus K1 (zwei Personen), Hub-Tab „Besprechungen“, Modellzeilen, Live-Text mit Sprache statt Tönen als Mikrofon, Worker ohne Netz (CDP-Netzprotokoll), Dekodierbarkeit der Aufnahme (Rest M15), base-Block (Rest M14). Stand 26 grün, 0 rot, 2 übersprungen (die zwei Pflichtpunkte für Views mit Ausgabebereich, mit Grund: kein Eingabefeld im Live-Bereich, Bedienelemente stehen oberhalb).

Befunde aus dem Smoke, die ein DOM-Check nicht sah: `.pd-job` und `.pd-transcript` setzten `display: flex` nach `.pd-hidden` (gleiche Spezifität), die Job-Karte blieb mit „Saving the transcript …“ und dem Knopf Abbrechen stehen; erst das Bild zeigte es, der Check auf die Klasse blieb grün. Der Check misst jetzt `getComputedStyle().display`. Der Titelknopf der Liste war 15 px hoch (Ziel jetzt 24 px, WCAG 2.5.8). Eine Warnung `column-gap` („multicolumn“) der Store-CSS-Baseline bestand seit Aufgabe 12 und ist behoben.

Messung zur Sprechertrennung: in 60-s-Ausschnitten (je 27 bis 29 s der zweiten Person) findet sie nur einen Sprecher, bei 150 s (je 71 s) zwei: `minClusterSize` 12 bei Schritt 2,5 s verlangt rund 30 s zusammenhängend. Cockpit-Task zu kurzen Aufnahmen; der Smoke nimmt 150 s.

Opus-Schluss-Review P6 (`.superpowers/sdd/2026-11-03-plan-2-transkript/p6-review.md`, 1 kritisch, 8 wichtig, 9 klein; nur am Code gelesen). Behoben: K1 `requiredSets` enthielt `vad` nicht (der Ein-Klick-Weg ließ Stufe 1 ohne Filter für Stille laufen; Smoke lädt jetzt über den Nutzerweg), W1 Aufnahme bricht einen laufenden Lauf ab, W2 Entfernen eines fremden Modells lässt Lauf und Live-Strom leben und ist während der Arbeit gesperrt, W3 die Vorprüfung gegen `MAX_STAGE1_MIN` lehnt erst über dem Doppelten der Grenze ab (Wanduhr mit Pausen), W4 verschobene Audiodatei fällt auf den `audio`-Link zurück, W5 die Mikrofon-Verarbeitung „aus“ gilt nur mit laufender Modell-VAD (am iPhone bleibt die Browser-Verarbeitung; gemessen ist „aus“ nur mit Silero am M5), k6, k8. W8 (`start` unquotet, `end` quotet) gemessen: Obsidian liest beide Schreibweisen in der Aufnahme und im Import als Text (`typeof` string); die Begründung in `vault-notes.ts`, ein unquotetes `14:55` werde als 895 gelesen, gilt für YAML-1.1-Leser außerhalb von Obsidian (PyYAML), nicht für Obsidian selbst; die Anführungszeichen bleiben für diese Leser, die uneinheitliche Schreibweise ist ohne Folge. Als Tasks mit Urteil abgelegt: W6 (Import ohne Längengrenze), W7 (webgpu-Messung und Vertragswortlaut „Audio-Uhr der Aufnahme“), die kleinen Befunde k1 bis k3, k5, k7, k9. Kosten bei Irrtum der Entscheidung zu W3: eine Besprechung mit sehr langer Pause und mehr als 180 Minuten Wanduhr wird vor dem Dekodieren abgelehnt, auch wenn ihr Audio darunter läge.

Nicht gemessen: ob das Abbrechen von Stufe 1 beim Aufnahmestart (W1) den Live-Strom der neuen Aufnahme übersteht (der Worker wird beendet und startet neu); geprüft ist nur der Abbruch selbst (Test), nicht der Lauf in Obsidian.

Smoke-Treiber: Der erste Klick auf den Hub-Tab nach dem Import kommt nicht an (n=5 von 5, am Tab kommt kein Ereignis an); der Treiber wiederholt, Cockpit-Task zur Ursache. Das Rezept im Kopf von `gui-smoke.ts` ist berichtigt: die Umgebung gehört per `export` vor `acquire` und `messlauf.sh`.

