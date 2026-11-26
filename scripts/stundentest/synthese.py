"""Synthetischer Stundentest — Audiodatei aus dem Gesprächstext (Messrahmen Welle 38, docs/internal/messrahmen.md).

Liest die Wahrheit mit geplanten Zeiten (tests/fixtures/stundentest/ST1.truth.json), spricht jeden Abschnitt mit einer Stimme und schreibt:

  <aus>/ST1-24k.wav      native Rate des Modells, zum Abspielen über die Mac-Lautsprecher (afplay)
  <aus>/ST1.wav          16 kHz mono 16 bit, Format des Prüfkorpus, für den Datei-Import
  <aus>/ST1.truth.json   dieselbe Wahrheit mit den gemessenen Zeiten der erzeugten Datei (meta.zeiten = "synthese")
  <aus>/synthese.json    Quelle, Stimmen (Tupel nach PROF-MEDIA-02), Modell, Wanduhr, Echtzeitfaktor
  <aus>/teile/NNNN.wav   je Abschnitt; ein abgebrochener Lauf setzt dort fort

Zwei Quellen der Stimmen:

  voicelab (Vorgabe, S1=Lilith, S2=Constantin): die Personas holt der Dienst voicelab (uv run voicelab serve, Port 8766), der die Stimmen
    besitzt. Je Figur ein Auftrag mit allen ihren Abschnitten als Absätzen, weil die Erzeugung stochastisch ist und Nachbarn aus
    verschiedenen Läufen hörbar driften (voicelab ANGEBOT.md, sprechzeilen). Die Grenzen der Abschnitte kommen aus den progress-Ereignissen
    und der Stückelung, die voicelab selbst rechnet (voicelab.markdown.chunk, über uv run im voicelab-Repo); die Figurdatei liegt unter
    <aus>/stimmen/<Sprecher>-24k.wav, ein abgebrochener Lauf holt nur die fehlende Figur neu.
  customvoice (S1=serena, S2=ryan): feste Stimmen von Qwen3-TTS CustomVoice im eigenen Prozess, Satz für Satz (Basislauf 2026-11-26).

Modell-Lauf (nur in der Modell-Runde, mit Netzteil):
  python3 scripts/stundentest/synthese.py --aus <ordner> [--nur 3]                                  (voicelab-Dienst muss laufen)
  <tts-lab>/.venv/bin/python scripts/stundentest/synthese.py --quelle customvoice --aus <ordner>    (lädt rund 8 GB nach MPS)
Trockenlauf ohne Modell (Ton statt Sprache, prüft Satzteilung, Zeiten, Zusammensetzen, Umrechnung und Wahrheit):
  python3 scripts/stundentest/synthese.py --aus <ordner> --attrappe
"""

from __future__ import annotations

import argparse
import hashlib
import json
import math
import os
import re
import shutil
import struct
import subprocess
import sys
import time
import urllib.request
import wave
from pathlib import Path

REPO = Path(__file__).resolve().parents[2]
MODELL = "Qwen/Qwen3-TTS-12Hz-1.7B-CustomVoice"
VOICELAB_REPO = Path(os.environ.get("VOICELAB_REPO", Path.home() / "Projects/jkaindl/apps/voicelab"))
VOICELAB_LIZENZ = "AGPL-3.0-or-later (Code); Personas synthetisch aus VoiceDesign, keine Aufnahme eines Menschen"
STIMMEN = {"voicelab": "S1=Lilith,S2=Constantin", "customvoice": "S1=serena,S2=ryan"}
SATZ = re.compile(r"(?<=[.!?])\s+")


def schreib_wav(pfad: Path, samples: list[float], sr: int) -> None:
    with wave.open(str(pfad), "wb") as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(sr)
        w.writeframes(struct.pack(f"<{len(samples)}h", *(max(-32768, min(32767, round(s * 32767))) for s in samples)))


class Attrappe:
    """Ton statt Sprache: 2,5 Wörter je Sekunde, ein Sinuston je Stimme. Kein Modell."""

    sr = 24000

    def sprich(self, text: str, stimme: str) -> list[float]:
        dauer = max(0.4, len(text.split()) / 2.5)
        f = 180 if stimme.endswith("1") or stimme in ("serena", "vivian") else 120
        return [0.2 * math.sin(2 * math.pi * f * i / self.sr) for i in range(int(dauer * self.sr))]


class Qwen:
    def __init__(self) -> None:
        import torch  # noqa: PLC0415 (nur im Modell-Lauf)
        from qwen_tts import Qwen3TTSModel  # noqa: PLC0415

        geraet = "mps" if torch.backends.mps.is_available() else "cpu"
        t0 = time.time()
        self.m = Qwen3TTSModel.from_pretrained(MODELL, device_map=geraet, dtype=torch.bfloat16)
        print(f"Modell {MODELL} auf {geraet} in {time.time() - t0:.1f} s geladen", flush=True)
        self.namen = {s.lower().replace(" ", "_"): s for s in self.m.get_supported_speakers()}
        self.sr = None

    def sprich(self, text: str, stimme: str) -> list[float]:
        name = self.namen.get(stimme.lower())
        if name is None:
            sys.exit(f"Stimme {stimme} gibt es nicht (vorhanden: {', '.join(sorted(self.namen))})")
        wavs, sr = self.m.generate_custom_voice(text=text, speaker=name, language="German")
        self.sr = sr
        return [float(x) for x in wavs[0]]

def git_stand(repo: Path) -> dict:
    """Repo, Commit und ob der Baum sauber war; ohne Git: None-Felder statt Abbruch."""
    def git(*args: str) -> str | None:
        r = subprocess.run(["git", "-C", str(repo), *args], capture_output=True, text=True)
        return r.stdout.strip() if r.returncode == 0 else None
    url = git("remote", "get-url", "origin")
    return {"repo": url or repo.name, "commit": git("rev-parse", "HEAD"), "sauber": git("status", "--porcelain") == ""}


# Läuft im Python des voicelab-Repos: Stückelung, Pausen, Modell und Stimme kommen von dort, nicht aus einer Kopie hier.
VOICELAB_HILFE = r"""
import hashlib, json, sys
from voicelab.engine import BASE_MODEL, SAMPLE_RATE
from voicelab.markdown import FILE_CHARS, chunk, speakable
from voicelab.texts import PAUSE_PARAGRAPH, PAUSE_SENTENCE
from voicelab.voices import load_registry
d = json.load(sys.stdin)
reg = load_registry()
out = {"modell": BASE_MODEL, "rate": SAMPLE_RATE, "pauseSatz": PAUSE_SENTENCE, "pauseAbsatz": PAUSE_PARAGRAPH, "figuren": {}}
for spk, f in d.items():
    v = reg.get(f["stimme"])
    if v is None:
        sys.exit(f"voicelab kennt die Stimme {f['stimme']} nicht (vorhanden: {', '.join(sorted(reg))})")
    text = speakable(f["text"])
    ref = v.path
    out["figuren"][spk] = {"text": text, "stuecke": [[c, p] for c, p in chunk(text, FILE_CHARS)],
        "stimme": {"name": v.name, "art": v.kind, "instruct": v.instruct, "refText": v.ref_text,
                   "refDatei": ref.name if ref else None,
                   "refSha256": hashlib.sha256(ref.read_bytes()).hexdigest() if ref and ref.is_file() else None}}
print(json.dumps(out, ensure_ascii=False))
"""


class Voicelab:
    """Holt die Abschnitte einer Figur in einem Auftrag beim voicelab-Dienst und schneidet sie an den Absatzgrenzen."""

    def __init__(self, url: str, aus: Path) -> None:
        self.url = url.rstrip("/")
        self.ordner = aus / "stimmen"
        self.ordner.mkdir(parents=True, exist_ok=True)
        try:
            gesund = json.loads(urllib.request.urlopen(f"{self.url}/api/health", timeout=10).read())
        except OSError as e:
            sys.exit(f"voicelab-Dienst unter {self.url} nicht erreichbar ({e}); starten: uv run voicelab serve (im voicelab-Repo)")
        print(f"voicelab {self.url}: {gesund}", flush=True)

    def hilfe(self, figuren: dict[str, dict]) -> dict:
        r = subprocess.run(["uv", "run", "--project", str(VOICELAB_REPO), "python", "-c", VOICELAB_HILFE],
                           input=json.dumps(figuren, ensure_ascii=False), capture_output=True, text=True)
        if r.returncode != 0:
            sys.exit(f"voicelab-Hilfe (uv run im {VOICELAB_REPO}) Exit {r.returncode}: {r.stderr.strip()[-800:]}")
        return json.loads(r.stdout.strip().splitlines()[-1])

    def auftrag(self, spk: str, stimme: str, text: str, name: str) -> dict:
        """Ein narrate-Auftrag; liest die Ereignisse bis done oder error, lädt die 24-kHz-Datei."""
        body = json.dumps({"kind": "narrate", "text": text, "voice": stimme, "language": "German", "mode": "auto",
                           "output": "24 kHz (Original)", "name": name, "play": False, "with_heading": False}).encode()
        req = urllib.request.Request(f"{self.url}/api/jobs", data=body, headers={"Content-Type": "application/json"})
        job = json.loads(urllib.request.urlopen(req, timeout=30).read())
        print(f"{spk} ({stimme}): Auftrag {job['id']}, Platz {job['position']}", flush=True)
        fortschritt: list[dict] = []
        ende = None
        name_ev = None
        with urllib.request.urlopen(f"{self.url}{job['events']}", timeout=600) as strom:
            for roh in strom:
                zeile = roh.decode("utf-8").rstrip("\r\n")
                if zeile.startswith("event: "):
                    name_ev = zeile[7:]
                elif zeile.startswith("data: "):
                    data = json.loads(zeile[6:])
                    if name_ev == "progress":
                        fortschritt.append(data)
                        print(f"{spk} {data['index']}/{data['total']} {data['seconds']:7.1f} s Audio (RTF {data['rtf']:.2f})", flush=True)
                    elif name_ev == "loading":
                        print(f"{spk}: {data['message']}", flush=True)
                    elif name_ev == "error":
                        sys.exit(f"{spk} ({stimme}): voicelab meldet {data}")
                    elif name_ev == "done":
                        ende = data
        if ende is None:
            sys.exit(f"{spk} ({stimme}): Ereignisstrom endete ohne done")
        ziel = self.ordner / f"{spk}-24k.wav"
        urllib.request.urlretrieve(f"{self.url}/api/files/{ende['files'][0]['key']}", ziel)
        return {"auftrag": job["id"], "fortschritt": fortschritt, "ende": ende, "datei": ziel.name}

    def teile(self, segmente: list[dict], stimmen: dict[str, str], teile: Path, wahrheit_id: str) -> dict:
        """Schreibt teile/NNNN.wav für alle Abschnitte; gibt die Angaben je Figur für das Manifest zurück."""
        idx = {spk: [i for i, s in enumerate(segmente) if s["speaker"] == spk] for spk in stimmen}
        figuren = {spk: {"stimme": stimmen[spk], "text": "\n\n".join(segmente[i]["text"].strip() for i in ii)}
                   for spk, ii in idx.items() if ii}
        h = self.hilfe(figuren)
        angaben = {"modell": h["modell"], "pausen": {"satz": h["pauseSatz"], "absatz": h["pauseAbsatz"]}, "figuren": {}}
        for spk, f in h["figuren"].items():
            absatz = [k for k, (_, neu) in enumerate(f["stuecke"]) if neu]
            if len(absatz) != len(idx[spk]):
                sys.exit(f"{spk}: voicelab stückelt {len(absatz)} Absätze, erwartet {len(idx[spk])} Abschnitte")
            wn, wv = len(figuren[spk]["text"].split()), len(f["text"].split())
            if wn != wv:
                sys.exit(f"{spk}: voicelab spricht {wv} statt {wn} Wörter (speakable ändert den Text)")
            protokoll = self.ordner / f"{spk}.json"
            if protokoll.exists() and (self.ordner / f"{spk}-24k.wav").exists():
                lauf = json.loads(protokoll.read_text(encoding="utf-8"))
                print(f"{spk}: Figurdatei liegt schon da, Auftrag {lauf['auftrag']} wird wiederverwendet", flush=True)
            else:
                lauf = self.auftrag(spk, stimmen[spk], figuren[spk]["text"], f"protocol-droid-{wahrheit_id}-{spk}")
                protokoll.write_text(json.dumps({**lauf, "stuecke": f["stuecke"]}, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
            ends = [p["seconds"] for p in sorted(lauf["fortschritt"], key=lambda p: p["index"])]
            if len(ends) != len(f["stuecke"]):
                sys.exit(f"{spk}: {len(ends)} progress-Ereignisse, aber {len(f['stuecke'])} Stücke")
            with wave.open(str(self.ordner / lauf["datei"]), "rb") as w:
                sr, breite, n = w.getframerate(), w.getsampwidth(), w.getnframes()
                roh = w.readframes(n)
            if breite != 2 or sr != h["rate"]:
                sys.exit(f"{spk}: Figurdatei {breite * 8} bit {sr} Hz, erwartet 16 bit {h['rate']} Hz")
            # Abschnitt k = Stücke absatz[k] … absatz[k+1]-1; Anfang nach der Absatzpause, Ende am progress-Wert (auf 10 ms gerundet).
            for k, i in enumerate(idx[spk]):
                a = absatz[k]
                b = (absatz[k + 1] if k + 1 < len(absatz) else len(ends)) - 1
                von = 0.0 if a == 0 else ends[a - 1] + h["pauseAbsatz"]
                bis = ends[b]
                v, z = min(n, round(von * sr)), min(n, round(bis * sr))
                schreib_roh(teile / f"{i:04d}.wav", roh[2 * v: 2 * z], sr)
            ende = lauf["ende"]
            angaben["figuren"][spk] = {
                "stimme": {"engine": "voicelab (Qwen3-TTS, generate_voice_clone)", "modell": h["modell"], "persona": f["stimme"]["name"],
                           "modus": ende.get("mode"), "sprache": ende.get("language"), "referenz": f["stimme"]},
                "auftrag": lauf["auftrag"], "stuecke": len(ends), "audioSek": ende.get("audio_seconds"), "rechenSek": ende.get("gen_seconds"),
                "rtf": ende.get("rtf")}
        return angaben


def schreib_roh(pfad: Path, roh: bytes, sr: int) -> None:
    with wave.open(str(pfad), "wb") as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(sr)
        w.writeframes(roh)


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--wahrheit", default=str(REPO / "tests/fixtures/stundentest/ST1.truth.json"))
    ap.add_argument("--aus", required=True)
    ap.add_argument("--quelle", choices=sorted(STIMMEN), default="voicelab")
    ap.add_argument("--stimmen", default=None, help="Vorgabe je Quelle: " + "; ".join(f"{q} {s}" for q, s in STIMMEN.items()))
    ap.add_argument("--voicelab-url", default="http://127.0.0.1:8766")
    ap.add_argument("--pause-satz", type=float, default=0.25)
    ap.add_argument("--pause-wechsel", type=float, default=0.7)
    ap.add_argument("--nur", type=int, default=0, help="nur die ersten N Abschnitte (Probe)")
    ap.add_argument("--attrappe", action="store_true", help="Ton statt Modell (Trockenlauf)")
    a = ap.parse_args()

    wahrheit = json.loads(Path(a.wahrheit).read_text(encoding="utf-8"))
    quelle = "attrappe" if a.attrappe else a.quelle
    stimmen = dict(p.split("=", 1) for p in (a.stimmen or STIMMEN["customvoice" if a.attrappe else a.quelle]).split(","))
    if set(wahrheit["speakers"]) - set(stimmen):
        sys.exit(f"--stimmen deckt nicht alle Sprecher ab: {wahrheit['speakers']}")
    if len(set(stimmen.values())) != len(stimmen):
        sys.exit("zwei Sprecher mit derselben Stimme: die Sprechertrennung hätte nichts zu trennen")
    aus = Path(a.aus)
    teile = aus / "teile"
    teile.mkdir(parents=True, exist_ok=True)
    segmente = wahrheit["segments"][: a.nur] if a.nur else wahrheit["segments"]

    t_start = time.time()
    rechen_s = 0.0
    erzeugt_s = 0.0
    voicelab = None
    if quelle == "voicelab":
        if all((teile / f"{i:04d}.wav").exists() for i in range(len(segmente))) and (aus / "stimmen-angaben.json").exists():
            voicelab = json.loads((aus / "stimmen-angaben.json").read_text(encoding="utf-8"))
        else:
            voicelab = Voicelab(a.voicelab_url, aus).teile(segmente, stimmen, teile, wahrheit["id"])
            (aus / "stimmen-angaben.json").write_text(json.dumps(voicelab, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
        for f in voicelab["figuren"].values():
            rechen_s += f["rechenSek"] or 0.0
            erzeugt_s += f["audioSek"] or 0.0
    tts = None if voicelab else Attrappe() if a.attrappe else Qwen()
    for i, seg in enumerate(segmente):
        teil = teile / f"{i:04d}.wav"
        if teil.exists():
            continue
        t0 = time.time()
        stimme = stimmen[seg["speaker"]]
        samples: list[float] = []
        for k, satz in enumerate(s for s in SATZ.split(seg["text"].strip()) if s):
            if k > 0:
                samples += [0.0] * int(a.pause_satz * (tts.sr or 24000))
            samples += tts.sprich(satz, stimme)
        sr = tts.sr or 24000
        schreib_wav(teil, samples, sr)
        dt = time.time() - t0
        rechen_s += dt
        erzeugt_s += len(samples) / sr
        print(f"{i + 1}/{len(segmente)} {seg['speaker']} {len(samples) / sr:5.1f} s Audio in {dt:5.1f} s (RTF {dt / max(1e-9, len(samples) / sr):.2f})", flush=True)

    # Zusammensetzen, Zeiten aus der erzeugten Datei: Rohbytes je Abschnitt anhängen, nie die ganze Stunde im Speicher.
    neu = []
    sr0 = None
    frames = 0
    nativ = None
    out = None
    for i, seg in enumerate(segmente):
        with wave.open(str(teile / f"{i:04d}.wav"), "rb") as w:
            sr, roh = w.getframerate(), w.readframes(w.getnframes())
        if sr0 is None:
            sr0 = sr
            nativ = aus / f"{wahrheit['id']}-{sr0 // 1000}k.wav"
            out = wave.open(str(nativ), "wb")
            out.setnchannels(1)
            out.setsampwidth(2)
            out.setframerate(sr0)
        elif sr != sr0:
            sys.exit(f"Abschnitt {i}: Rate {sr} statt {sr0}")
        if i > 0:
            stille = int(a.pause_wechsel * sr0)
            out.writeframes(b"\x00\x00" * stille)
            frames += stille
        start = frames / sr0
        out.writeframes(roh)
        frames += len(roh) // 2
        neu.append({**seg, "start": round(start, 3), "end": round(frames / sr0, 3)})
    out.close()
    ziel = aus / f"{wahrheit['id']}.wav"
    if shutil.which("ffmpeg") is None:
        sys.exit("ffmpeg fehlt (brew install ffmpeg)")
    subprocess.run(["ffmpeg", "-v", "error", "-y", "-i", str(nativ), "-ar", "16000", "-ac", "1", "-sample_fmt", "s16", str(ziel)], check=True)

    modell = "attrappe" if a.attrappe else voicelab["modell"] if voicelab else MODELL
    meta = {**wahrheit.get("meta", {}), "zeiten": "synthese", "quelle": quelle, "stimmen": stimmen, "modell": modell,
            "pauseSatz": a.pause_satz, "pauseWechsel": a.pause_wechsel, "abschnitte": len(neu), "nur": a.nur or None}
    w2 = {**wahrheit, "durationSec": round(frames / sr0, 3), "segments": neu, "meta": meta}
    (aus / f"{wahrheit['id']}.truth.json").write_text(json.dumps(w2, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
    if voicelab:
        tupel = {spk: f["stimme"] for spk, f in voicelab["figuren"].items()}
        figuren = {spk: {k: v for k, v in f.items() if k != "stimme"} for spk, f in voicelab["figuren"].items()}
        herkunft = {"from": "voicelab, Angebot sprechzeilen (POST /api/jobs)", **git_stand(VOICELAB_REPO), "license": VOICELAB_LIZENZ}
    else:
        tupel = {spk: {"engine": "qwen_tts generate_custom_voice" if not a.attrappe else "attrappe", "modell": modell, "persona": s}
                 for spk, s in stimmen.items()}
        figuren, herkunft = None, None
    bericht = {"quelle": quelle, "erzeugtVon": git_stand(REPO), "herkunft": herkunft, "stimmeTupel": tupel, "figuren": figuren,
               "modell": meta["modell"], "stimmen": stimmen, "audioSek": round(frames / sr0, 1), "wanduhrSek": round(time.time() - t_start, 1),
               "rechenSekDieserLauf": round(rechen_s, 1), "erzeugtSekDieserLauf": round(erzeugt_s, 1),
               "rtfDieserLauf": round(rechen_s / erzeugt_s, 3) if erzeugt_s else None, "dateien": [nativ.name, ziel.name, f"{wahrheit['id']}.truth.json"]}
    (aus / "synthese.json").write_text(json.dumps(bericht, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
    print(json.dumps(bericht, ensure_ascii=False), flush=True)
    return 0


if __name__ == "__main__":
    sys.exit(main())
