# AGENTS.md

Orientierung für KI-Agenten und Mitwirkende an diesem Repository. Workspace-weite Standards (comply-or-explain): siehe `../../workspace/_docs/CONVENTIONS.md` (maintainer-lokal, nicht Teil dieses Repos, ignorieren, falls im Klon nicht vorhanden).

**Profil:** `ts-node` · `obsidian-plugin`.

**Stand 2026-11-16: 0.3.2 veröffentlicht (Forgejo-Release und GitHub-Mirror über `release.mjs`, `ASSET_RELEASE` 0.3.2 mit 32 von 32 abrufbaren Modell-Dateien; die Modell-Dateien des alten Asset-Releases 0.3.0 sind seit 2026-11-18 gelöscht, 0.3.0 trägt nur noch main.js, manifest.json, styles.css, ZIP und checksums.sha256), code-kit-Pin 0.96.0, obsidian-kit-Pin 0.115.0 (seit Welle 39, 0.6.0 am 2026-12-01; Welle 38: 0.111.0; Welle 36: Statusleiste über `createStatusBarItem` mit Schalter `showStatusBar`, veröffentlicht als 0.4.0 am 2026-11-18 auf Forgejo, `ASSET_RELEASE` bleibt 0.3.2), Scanner `eslint-plugin-obsidianmd` 0.6.0 mit 0 Befunden, Gate grün (388 Tests, Welle 38), GUI-Smoke 29 grün · 0 rot · 2 übersprungen von 31 Punkten (Prüfkorpus K1, K2, K3, K5, K6, L1, C10, C20 unter `~/.cache/protocol-droid-corpus/v1`). Neu seit 0.3.1: Stufe 1 mit `asr-base` läuft an K5 (60 min) durch (`tolerateEmptyDecode`, die Ursache war `decode([])` in transformers.js, `docs/internal/decisions.md`), das Live-Modell wird beim Öffnen des Panels und beim Einschalten von `liveText` vorgewärmt (`live-warm`; `liveText` bleibt standardmäßig aus, Entscheidung Johannes 2026-11-15), `frontmatter-patch`-Datenfix aus dem Kit, Audio-Pfade mit `# ^ [ ] |` stehen als Text statt als falscher Wikilink. Weiter kein Store-Eintrag (Entscheidung Johannes: erst nach der vollständigen Kette); Releases fährt der Master (CORE-AGENT-14), Ablauf in `docs/internal/architecture.md` § Release. Als Nächstes: Plan 3 schreiben (Stufe 2 Verlaufsprotokoll, Personen); offen: Realtest mit echter Stimme und eine Stunde am iPhone (Handover), Import-Speicher am iPhone, M1-Messungen, noisy auf C20 (Silero-Urteil gemessen 0 %, Latenz in der Aufnahme offen, Task), Reste aus Plan 1.

## Dach-Kontext (obsidian-plugins)

Dieses Repo liegt unter dem Koordinations-Dach `obsidian-plugins/` (`../`). Vor dem Lösen eines Problems `../AGENTS.md` (Kit-first) und `../REGISTRY.md` prüfen; vor jeder UI-Arbeit ist `../UI-STANDARD.md` verbindlich. Geteilte Dach-Dateien (`REGISTRY`, `KIT-MATRIX`, `UI-STANDARD`, `tools/`) schreibt nur der Master.

## Project character

**Projekt:** `protocol-droid` (Protocol Droid), ein Obsidian-Plugin, das Besprechungen absturzsicher aufnimmt (fortlaufend in kurzen Stücken auf die Platte, mit Manifest zur Wiederherstellung), die Aufnahmequalität live anzeigt und später ein Protokoll daraus macht. Läuft auf Desktop und iOS (`isDesktopOnly: false`), Grundfunktion ohne andere Plugins. Plan 1 deckt nur die Aufnahme mit Qualitätsanzeige und Absturzsicherheit ab, ohne Netzwerkzugriff. Autor: Johannes Kaindl.

**Spec und Plan (verbindlich):** Coding-Cockpit `25_Coding/protocol-droid/_SDD/2026-11-02-protocol-droid-design.md` und `…-plan-1-aufnahme.md` (CORE-META-14: Specs, Pläne und Task-Reports leben im Cockpit, nicht im Repo).

## Architecture principles

- **Kit-first.** Alles Wiederverwendbare entsteht in `code-kit` (obsidian-frei) oder `obsidian-kit` und kommt vendored ins Repo; neue exportierte reine Funktionen sind gate-pflichtig (`python3 ../tools/bibliothek/gate.py --repo protocol-droid --liste`).
- **`src/core` ist rein**, ohne `obsidian`-Import; nur `src/main.ts` und die Obsidian-Schicht importieren `obsidian`. `npm run check:pure` prüft `src/core`, `src/vendor/code-kit` und `src/vendor/kit`.
- **Genau eine Ansicht** (Hub, UI-STANDARD §4), nur Theme-CSS-Variablen, Status nie nur über Farbe.
- **Vendoring-Ziele** (Pins in `tools/kit-sync.json`): `src/vendor/code-kit/` (code-kit `pcm`, `audio-quality`, `chunk-journal`, `rel-path`, `marker-zone`, `i18n`, `busy-guard`, `recorder`, `audio-mime`, `elapsed`, `speech-regions`, `filename-template`, `local-stamp`, `format-bytes`, `diarization`, `diarization-score`, `asset-store`, `cache-download`, `decode-audio`, `network-guard`, `error-message`, `asr-chunks`, `loopback`), `src/vendor/kit/` (obsidian-kit `frontmatter-patch`, `frontmatter`, `vault-path`), `src/vendor/kit-obsidian/` (`hub`), `tests/vendor/kit/` (`obsidian-mock`).

## Commands

- `npm run gate` lintet (Zero Warnings), prüft Typen, testet, prüft die Reinheit und baut; Pflicht vor jedem Commit.
- `npm run lint`, `npm test`, `npm run check:pure`, `npm run build` einzeln; `npm run typecheck:test` prüft `tests/`.
- `tools/sync-kit.sh` vendort neu, `tools/sync-kit.sh --check` vergleicht nur (Exit 1 bei Abweichung); Ablauf `../tools/kit-sync/README.md`.
- `npm run assets:upload <tag>` (Dach-Skript `../tools/release/upload-assets.mjs`) lädt `dist-assets/` an das Forgejo-Release; `npm run assets:verify [tag]` (`../tools/release/verify-assets.mjs`) lädt danach jede Datei des Manifests anonym und vergleicht Größe und SHA-256.
- `npm run deploy` baut und kopiert `main.js`, `manifest.json`, `styles.css` nach `$OBSIDIAN_PLUGIN_DIR`.
- `npm run smoke:gui -- --port <port>` fährt den GUI-Smoke gegen eine Zweitinstanz mit künstlichem Mikrofon (Rezept im Kopf von `scripts/gui-smoke.ts`; Aufruf über `../tools/obsidian-cdp/messlauf.sh` mit `EXTRA_ARGS`); `npm run fixture:smoke` erzeugt `fixtures/smoke/signal.wav` (nicht getrackt).
- `python3 ../tools/treiber_check.py` und `python3 ../tools/template_drift_check.py` prüfen Treiber und Vorlagen-Dateien des Dachs.

## Conventions

- Texte ausschließlich in `src/i18n/strings.ts` (DE/EN über das vendorte `i18n`); `tests/strings.test.ts` prüft die Schlüsselmengen.
- Vendorte Dateien nie von Hand editieren; Re-Vendoring über `tools/sync-kit.sh`.
- Timer nur über `window.setInterval`/`window.setTimeout` oder eine injizierte Uhr; vergangene Zeit je Takt messen, nicht Takte zählen.
- Markdown-Dateien: ein Absatz je Zeile; keine absoluten Benutzerpfade in getrackten Dateien (`npm test` prüft das).
- Release nur über den Master (CORE-AGENT-14); `npm run release` braucht das Dach (`../tools/release/`).

## Gotchas

- **`grep` ist auf dem Rechner ugrep und respektiert `.gitignore`** (Treffer in `src/vendor` können fehlen); im Zweifel `/usr/bin/grep`.
- **Die Dateien `eslint.config.mjs`, `scripts/check-no-*.mjs` und `.github/workflows/release.yml` sind Vorlagen-Kopien** (`tools/template_drift_check.py`); Abweichungen nur in `eslint.overrides.mjs`.
- **Künstliches Mikrofon im Smoke braucht `--disable-features=AudioServiceSandbox` (gemessen 2026-11-02, Obsidian 1.15.0, macOS):** ohne den Schalter öffnet `--use-fake-device-for-media-stream` zwar ein Gerät, die WAV-Datei kommt aber nicht an (Stille, Peak 0); mit ihm Peak 0,74 und 10 von 10 Punkten. Die Vorprobe im Treiber meldet es als `unmeasured`.
- **Aufnahmeformat ist `audio/mp4` (`.m4a`), WebM nur als Rückfall (Plan 1b, gemessen 2026-11-03, Obsidian 1.15.0 Mac):** Obsidian ordnet `.webm` den Videos zu, die Aufnahme vom iPhone kam ohne Audiodatei am Mac an; `RECORDER_MIME_PREFERENCE` in `src/obsidian/recording-session.ts` setzt den Vorzug (Option `mimePreference` des Rekorder-Bausteins ab code-kit 0.49.0), dazu 48 kbit/s. Die `.m4a` trägt eine Dauer, die WebM nicht. Ob Sync die `.m4a` überträgt, belegt erst die Wiederholungsaufnahme am iPhone.
- **Der Befehl „Start/Stop“ startet mit dem Entwurf des Panels** (`RecordingSession.startFromDraft`): Titel und Ankündigung, die im Panel stehen, gelten auch für den Befehl.

- **Ein Messmodus braucht eine Kontrollprobe, dass der gemeinte Pfad lief (CORE-TEST-08):** Der Rekorder lieferte keinen PCM, solange `main.ts` ihm `createWorkletModuleUrl` und `AudioWorkletNodeCtor` nicht gab ("no AudioWorklet support"); Modell-VAD und Live-Text liefen nie, die Qualitätsmessung fiel still auf das Energie-Gate zurück und die erste Mikrofon-Messung (2026-11-03) maß den falschen Pfad. Seit `1267afe` sichern ein Test (`tests/main.test.ts`) und die Kontrollprobe im Treiber (`vadBloecke`) es.
- **Live-Verzögerung wird auf der Audio-Uhr des Renderers gemessen (`arrivedSec`), nicht auf der des Workers (`readyAudioSec`):** Die wasm-Erkennung blockiert den Worker, seine Uhr steht dann still und die Verzögerung erschiene viel zu klein (Prüfer P5, 2026-11-03).
- **Während einer Messung weder `npm run assets`/`gate` noch Änderungen an `src/` oder `scripts/*.ts`:** `messlauf.sh` baut das Plugin und bündelt die Treiber bei jedem Lauf neu, der Asset-Server wird vom Worker-Hash bestimmt.
- **Zwei Läufe mit demselben Profil (`/tmp/obs-test-protocol-droid-smoke`) gehen nicht zugleich:** der Treiber bricht mit "Profil belegt" ab; Läufe nacheinander, auch bei verschiedenen Ports.
- **Der Worker hat keinen Netzzugang** (Wächter, Net-Log der Ladeprobe); Modelle kommen aus der Cache API, `env.allowRemoteModels` bleibt wegen transformers.js an. `main.js` bleibt unter 5 MB, Modelle liegen als Release-Assets (`scripts/upload-assets.mjs`, prüft Tag und Ordner gegen das Manifest).
- **`.pd-hidden` schlägt kein `display`, das eine spätere Regel setzt (gleiche Spezifität, spätere gewinnt):** `.pd-job` und `.pd-transcript` blieben so sichtbar; ihre Verstecken-Regeln stehen in `styles.css` hinter den Anzeigeregeln, und der Smoke prüft `getComputedStyle().display`, nicht die Klasse (2026-11-03). Neue Elemente mit `pd-hidden` und eigenem `display` brauchen dieselbe Regel.
- **Der GUI-Smoke lädt nicht alle Modelle selbst:** er lädt vorab Laufzeit, Sprechertrennung und `asr-base` und holt die Sprachfindung über den Klick der Zeile „Modelle für die Transkription“, damit der Nutzerweg trägt (P6 K1); Ausschnitt 60 s aus K1 (ab Sekunde 315, je rund 29 s), der Fall der kurzen Aufnahme: seit `shortBelow`/`shortMinClusterSize` in `DEFAULT_DIARIZE` (Mindestgröße 6 unter 300 Einbettungen) trennt er zwei Personen, mit 12 nur eine.
- **Vorgaben nach Messung stehen nur für den M5** (`DEFAULT_DIARIZE`, `DEFAULT_ASR_MODEL`, `MAX_STAGE1_MIN`, Live-Modell); der M1 ist offen (`docs/internal/decisions.md`, Cockpit-Task).

## UI-Abweichungen

- **model-bar** — Grund: Das Modell-Dropdown liegt im Einstellungs-Tab (Wahl des Spracherkennungsmodells, `src/obsidian/settings-tab.ts`), nicht in einer Ansicht, die Anfragen an ein LLM schickt; die Kit-Modellzeile (`buildModelBar`) ist der Baustein für Ansichten mit LLM-Anfrage, protocol-droid schickt keine (Spracherkennung läuft lokal im Worker). Gemessen 2026-11-11 als Fehlalarm von `tools/ui_adoption_check.py` (Indikatoren `.models` und `addDropdown` in derselben Datei)
  — gilt-solange: `src/obsidian/settings-tab.ts` enthaelt-nicht `buildModelBar`

## Context index

- Vor einer Änderung an Vendoring-Pins oder -Zielen: `../tools/kit-sync/README.md`.
- Vor einem Release: `docs/internal/architecture.md` § Release (Assets, `ASSET_RELEASE`), `../.claude/rules/release-und-store.md` und der Skill `plugin-release-setup`.
- Vor einer Änderung an Aufbau, Worker, Modellen oder der Kette der Stufen: `docs/internal/architecture.md`.
- Bevor du eine gemessene Vorgabe (`DEFAULT_*`, `MAX_STAGE1_MIN`, `liveText`) änderst oder eine Messung wiederholst: `docs/internal/decisions.md`.
- Vor UI-Arbeit: `../.claude/rules/ui-bausteine.md` und `../UI-STANDARD.md`.
- Bevor du gegen ein laufendes Obsidian fährst: `../.claude/rules/obsidian-instanz.md`, `../.claude/rules/cdp-lock.md`, `../.claude/rules/staging-vaults.md`.
- Vor dem Stundentest (`scripts/stundentest/`): `docs/internal/messrahmen.md`.

## Memory

Projekt-Memory unter `~/.claude/projects/<slug>/memory/`. Lesestoff für Johannes gehört ins Cockpit (`25_Coding/protocol-droid/` im Arbeits-Vault), nicht ins Memory.

## Abweichungen von der Leitkonvention

Keine.
