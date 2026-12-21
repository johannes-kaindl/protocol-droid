# Aufbau

Wo was liegt und wie die Teile zusammenspielen, Stand 0.2.0 (2026-11-03), Schichten seit dem Umzug ins Kit (2026-12-05). Das Warum hinter Vorgaben und Messungen steht in `decisions.md`, die Nutzersicht in `docs/` (Diátaxis), die Befehle in `AGENTS.md`.

## Schichten

Seit Welle 42 (2026-12-05) liegt der Code als App `protocol-droid` in obsidian-kit (`src/apps/protocol-droid/`, Tests unter `tests/apps/protocol-droid/`) und wird nach `src/vendor/kit-app/protocol-droid/` vendort; die Namen `core/`, `obsidian/` und `worker/` unten meinen die Ordner der App. Änderungen entstehen im Kit, kommen per Pin und `npm run styles` hierher.

- **`core/`** ist rein, ohne `obsidian`-Import (`npm run check:pure`): der Automat der Aufnahme (`session-machine.ts`), Namen und Notiz einer Besprechung samt Marker-Zone für spätere Stufen (`meeting.ts`), die Dateiformate `aufnahme.json` (`recording-log.ts`) und `transkript.json` (`transcript.ts`, mit `MAX_STAGE1_MIN`), die lesbare Ansicht (`transcript-view.ts`), das Zeilenmodell der Besprechungsliste (`meetings-list.ts`), der Phrasenschnitt des Live-Texts (`live-phrases.ts`), Qualitätsbefunde über die ganze Aufnahme (`quality-timeline.ts`), der Importplan (`import-plan.ts`), die Modellmengen (`model-sets.ts`), das Engine-Manifest (`engine-manifest.ts` redaktionell, `engine-manifest.generated.ts` mit Größe und SHA-256) und die Nachrichten zwischen Host und Worker (`worker-protocol.ts`).
- **`obsidian/`** verdrahtet. Die Hälfte der Module importiert `obsidian` trotzdem nicht (Sitzung, Wiederherstellung, Import, Stufe 1, Engine-Host, Läufe, Live-Strom): sie bekommen alles Äußere über ein `…Deps`-Objekt und sind mit Fakes testbar. `obsidian` importieren die Ansicht und ihre Panels, die Einstellungen, die Vault-Adapter, der Transport (`requestUrl`) und die Meldungen.
- **`worker/`** ist der eine Web-Worker `pd-worker`, in dem alle Modelle laufen: Sprachaktivität (`vad.ts`, Silero v5), Sprechertrennung (`diarize.ts`, pyannote-segmentation-3.0 und WeSpeaker), Spracherkennung (`transcribe.ts`, Whisper), Live-Strom (`live.ts`). `network-guard-install.ts` ist sein erster Import und sperrt das Netz.
- **`src/vendor/`** enthält die App und Kit-Snapshots (`tools/sync-kit.sh`, Pins in `tools/kit-sync.json`), nie von Hand editiert. Die reinen Teile der Sprechertrennung, die Sprechbereiche, der Asset-Speicher, der Netz-Wächter und der Rekorder sind Kit-Bausteine; ihre Katalogzeilen stehen in `../REGISTRY.md`.
- **`obsidian/app.ts`** setzt alles zusammen und ist die einzige Stelle mit Browser-Konstruktoren (`AudioContext`, `OfflineAudioContext`, Worklet-URL). Auf dem iPhone gibt es keinen Engine-Host (`Platform.isMobile`), dort nur Aufnahme und Import.
- **Im Plugin bleiben** `src/main.ts` (`mountProtocolDroid(this, { releaseBaseUrl, assetRelease, sets })`), `src/core/engine-manifest.ts` (die beiden Release-Konstanten; `../tools/release/lib/asset-manifest.mjs` liest sie von hier, ohne die Datei entfiele die Asset-Prüfung im Release still), `engine-manifest.generated.ts`, der Asset-Build, `styles.css` (erzeugt) und die Treiber unter `scripts/`. Die Naht für Treiber (`session`, `jobs`, `models`, `settings` …) hängt am Plugin-Objekt (`ProtocolDroidSeam` im Index der App).

## Die Kette im Code

Spec §3: jede Stufe ist eine Datei und lässt sich aus ihrer Vorstufe neu erzeugen. Gebaut sind Stufe 0 und 1.

**Stufe 0, Aufnahme.** Panel und Befehl „Start/Stop“ gehen an `RecordingSession` (`recording-session.ts`); sie speist Eingaben in den reinen Automaten und führt dessen Effekte aus. Der Rekorder (code-kit `recorder`, `audio/mp4` zuerst, 48 kbit/s) liefert Stücke an das Journal (code-kit `chunk-journal`), das über `VaultBinaryStore` nach `<ordner>/.recording-parts/` schreibt: erst das Teil, dann das Manifest. Beim Stopp schreibt die Sitzung `aufnahme.json` aus dem Manifest und setzt danach die Datei `aufnahme.<ext>` zusammen (Segment 2 und folgende als `aufnahme-<n>.<ext>`). Die Notiz entsteht über `vault-notes.ts` mit `processFrontMatter`, Änderungen über den Kit-`patchFrontmatter`. Nach einem Absturz findet `recovery.ts` offene Journale im eingestellten Ordner und in den gemerkten `knownRoots`.

**Qualität und Live-Text während der Aufnahme.** Der Pegel läuft über den Analyser des Rekorders und `audio-quality` (code-kit). Sind die Modelle da, speist der PCM-Abgriff des Rekorders (`onPcm`, AudioWorklet) über `live-vad.ts` einen Strom im Worker: Silero liefert je Block ein Sprachurteil, das die Energie-Schwelle der Qualitätsmessung ersetzt, und mit eingeschaltetem `liveText` schneidet derselbe Strom Phrasen und erkennt sie (`live-text.ts`, `live.ts`). Der Live-Text wird nie gespeichert.

**Import.** `import.ts` dekodiert die Datei zur Probe und legt erst danach Ordner und Notiz an (`meeting-folder.ts`, derselbe Weg wie die Aufnahme); die Quelle wird nur gelesen.

**Stufe 1, Rohtranskript.** `TranscribeJobs` hält genau einen Lauf, den Panel, Befehl und Automatik teilen; eine beginnende Aufnahme bricht ihn ab. `stage1.ts` liest die Audiodateien über `aufnahme.json` (`audio-input.ts`: Mono, 16 kHz, eine gemeinsame Achse), lässt im Worker Sprachaktivität, Sprechertrennung und Spracherkennung laufen, verwirft Erkennungen in Stille (`filterBySpeech`), setzt Pausen aus VAD-Lücken ab 2 s, Unterbrechungen aus `aufnahme.json` und Qualitätsbefunde aus dem PCM, und schreibt `transkript.json` daneben, nie darüber (`nextTranscriptName`). Die Notiz verweist mit `transcript` auf die neueste Fassung; das Panel „Besprechungen“ zeigt sie lesbar an.

**Stufe 2 und 3** (Verlaufsprotokoll, Ergebnisprotokoll) sind nicht gebaut; sie schreiben später in die Marker-Zone der Notiz (`meeting.ts`). Planung: Cockpit-Task „Plan 3 schreiben“.

## Modelle, Worker und Assets

- **Bauzeit:** `npm run assets` (`scripts/build-assets.mjs`) holt die Modelle von Hugging Face zu gepinnten Commits in einen Cache des Entwicklers (`~/.cache/protocol-droid-assets/`), bündelt `pd-worker.js`, legt alles unter `dist-assets/` ab und schreibt Größe und SHA-256 nach `src/core/engine-manifest.generated.ts`. Die Prüfsummen landen so in `main.js`. `npm run check:manifest` (im Gate) bricht ab, wenn das generierte Manifest nicht zum Build passt; jede Änderung an `worker/` der App oder an einem dort benutzten Modul ändert den Worker-Hash.
- **Laufzeit:** Die Einstellungen zeigen die Mengen aus `model-sets.ts`; `ModelsController` lädt, bricht ab und entfernt. Geladen wird über den Kit-`AssetStore` mit dem Kit-Transport `fetch-via-request-url` (Obsidians `requestUrl`, weil `fetch` am CORS des ersten Weiterleitungsschritts scheitert; Zeitlimit je Datei aus `engine-factory.ts`) in die Cache API des Profils, außerhalb des Vaults. `engine-host.ts` prüft vor dem Start jede Datei gegen das Manifest, startet den Worker als Blob-Modul aus dem geprüften Text (`engine-factory.ts`) und schickt ihm die geprüften Puffer; der Worker liest sie über `env.customCache` und hat selbst kein Netz.
- **Herkunft der Assets:** `DEFAULT_ASSET_BASE` = `RELEASE_BASE_URL/ASSET_RELEASE` (Forgejo-Release). `assetBaseUrl` in `data.json` ersetzt sie nur für Entwicklung und Messung und gilt nur für Loopback (`isLoopbackHttpUrl`).

## Release

Ein Release fährt der Master (CORE-AGENT-14): Forgejo ist `origin`, GitHub (privat) bekommt Branch, Tag und Release nur über den Dual-Push von `release.mjs` (seit 0.2.1; bis 0.2.0 `--no-github`); kein Store-Eintrag (Entscheidung Johannes, `decisions.md`).

1. `npm run gate`, dann `npm run release -- <version>` (Dach `../tools/release/`; Probe mit `--dry-run`, null Warnungen).
2. **Nur wenn sich Assets geändert haben** (der Worker-Hash oder ein Modell, sichtbar am Diff von `engine-manifest.generated.ts`): vor dem Release `ASSET_RELEASE` in `src/core/engine-manifest.ts` auf die neue Version setzen, nach dem Release `npm run assets` und `npm run assets:upload <ASSET_RELEASE>`. Sonst bleibt `ASSET_RELEASE` auf dem Release, an dem die Assets hängen; dieses Release darf nicht geleert werden. Nach einem Wechsel löscht der Master die Modell-Dateien des alten Asset-Releases (alles außer `main.js`, `manifest.json`, `styles.css`, ZIP und `checksums.sha256`), sobald `npm run assets:verify` für das neue 32 von 32 meldet (Entscheidung Johannes 2026-11-14, `decisions.md`); ältere Plugin-Versionen verlieren dann den Modell-Download.

   **Falle (Welle 35, drei Gate-Läufe verloren):** jede Änderung an `worker/` der App oder einem Vendor-Stück des Workers (also auch ein neuer Pin) kann den Hash in `src/core/engine-manifest.generated.ts`. `npm run gate` erzeugt das Manifest neu und vergleicht es mit dem **Index** (`git diff --exit-code`): nach der Änderung `npm run gate` einmal laufen lassen, die neu erzeugte Datei per `git add` stagen, `gate` ein zweites Mal. Beim Release 0.3.2 lief `release.mjs` ohne Assets bis zum Abrufschritt, hielt mit „HTTP 404“ an (der Tag bleibt) und lief nach `npm run assets`, `npm run assets:upload <tag>` und `npm run assets:verify <tag>` als Resume zu Ende. Das Löschen der Modell-Dateien am alten Asset-Release verweigerte der Auto-Mode-Klassifizierer; dafür liegt ein Skript unter `~/tmp/pd-asset-aufraeumen/`, das Johannes startet.
3. `npm run assets:verify` lädt jede Datei des Manifests anonym über die URL des Plugins und vergleicht Größe und SHA-256 (0.2.0: 32 von 32, rund 1,6 GB Download).
4. `npm run deploy` mit `OBSIDIAN_PLUGIN_DIR` auf den Plugin-Ordner von Pallas; Obsidian lädt die neue Fassung beim nächsten Start oder nach Aus- und Einschalten des Plugins.

## Messen und Prüfen

- **GUI-Smoke** `scripts/gui-smoke.ts`: gegen eine Zweitinstanz mit künstlichem Mikrofon, über `../tools/obsidian-cdp/messlauf.sh` mit `EXTRA_ARGS` und CDP-Lock (Rezept im Kopf der Datei).
- **Messtreiber** `scripts/messung.ts` mit den Modi `ladeprobe`, `sprechertrennung`, `stufe1`, `mikrofon` und `live`; der Messvertrag steht wörtlich im Kopf. Jeder Lauf schreibt ein JSON mit Gültigkeitsfeldern nach `~/.cache/protocol-droid-messung/`. Hilfen: `netlog.ts` (Chromium-Net-Log auswerten), `wer.ts` (Wortfehlerrate), `asset-server.ts` (lokaler Server für `assetBaseUrl`).
- **Prüfkorpus** `tools/corpus/` (`make_corpus.py`, Rezept `recipe-v1.json`, synthetisch montierte Stimmen K1 bis K6 und C10/C20) baut nach `~/.cache/protocol-droid-corpus/v1`.

## Wo der Arbeitsstand liegt

- Spec, Pläne, Messberichte und Tasks im Coding-Cockpit (`$CODING_COCKPIT_VAULT/25_Coding/obsidian-plugins/protocol-droid/`: `_SDD/`, `_Log/`, `_Tasks/`, Handover-Note), CORE-META-14.
- Das Ausführungs-Ledger von Plan 2 (Aufträge, Handoffs, Prüferberichte P1 bis P6, `progress.md`) liegt git-ignoriert unter `.superpowers/sdd/2026-11-03-plan-2-transkript/`, nur im Checkout auf dem M5.
