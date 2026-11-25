"""Synthetischer Stundentest — Audiodatei aus dem Gesprächstext (Messrahmen Welle 38, docs/internal/messrahmen.md).

Liest die Wahrheit mit geplanten Zeiten (tests/fixtures/stundentest/ST1.truth.json), spricht jeden Abschnitt Satz für Satz mit einer festen Stimme
von Qwen3-TTS CustomVoice (keine geklonte Stimme) und schreibt:

  <aus>/ST1-24k.wav      native Rate des Modells, zum Abspielen über die Mac-Lautsprecher (afplay)
  <aus>/ST1.wav          16 kHz mono 16 bit, Format des Prüfkorpus, für den Datei-Import
  <aus>/ST1.truth.json   dieselbe Wahrheit mit den gemessenen Zeiten der erzeugten Datei (meta.zeiten = "synthese")
  <aus>/synthese.json    Stimmen, Modell, Wanduhr, Echtzeitfaktor
  <aus>/teile/NNNN.wav   je Abschnitt; ein abgebrochener Lauf setzt dort fort

Modell-Lauf (nur in der Modell-Runde, mit Netzteil; lädt rund 8 GB nach MPS):
  <tts-lab>/.venv/bin/python scripts/stundentest/synthese.py --aus <ordner> [--stimmen S1=serena,S2=ryan] [--nur 3]
Trockenlauf ohne Modell (Ton statt Sprache, prüft Satzteilung, Zeiten, Zusammensetzen, Umrechnung und Wahrheit):
  python3 scripts/stundentest/synthese.py --aus <ordner> --attrappe
"""

import argparse
import json
import math
import re
import shutil
import struct
import subprocess
import sys
import time
import wave
from pathlib import Path

REPO = Path(__file__).resolve().parents[2]
MODELL = "Qwen/Qwen3-TTS-12Hz-1.7B-CustomVoice"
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


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--wahrheit", default=str(REPO / "tests/fixtures/stundentest/ST1.truth.json"))
    ap.add_argument("--aus", required=True)
    ap.add_argument("--stimmen", default="S1=serena,S2=ryan")
    ap.add_argument("--pause-satz", type=float, default=0.25)
    ap.add_argument("--pause-wechsel", type=float, default=0.7)
    ap.add_argument("--nur", type=int, default=0, help="nur die ersten N Abschnitte (Probe)")
    ap.add_argument("--attrappe", action="store_true", help="Ton statt Modell (Trockenlauf)")
    a = ap.parse_args()

    wahrheit = json.loads(Path(a.wahrheit).read_text(encoding="utf-8"))
    stimmen = dict(p.split("=", 1) for p in a.stimmen.split(","))
    if set(wahrheit["speakers"]) - set(stimmen):
        sys.exit(f"--stimmen deckt nicht alle Sprecher ab: {wahrheit['speakers']}")
    if len(set(stimmen.values())) != len(stimmen):
        sys.exit("zwei Sprecher mit derselben Stimme: die Sprechertrennung hätte nichts zu trennen")
    aus = Path(a.aus)
    teile = aus / "teile"
    teile.mkdir(parents=True, exist_ok=True)
    segmente = wahrheit["segments"][: a.nur] if a.nur else wahrheit["segments"]

    tts = Attrappe() if a.attrappe else Qwen()
    t_start = time.time()
    rechen_s = 0.0
    erzeugt_s = 0.0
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

    meta = {**wahrheit.get("meta", {}), "zeiten": "synthese", "stimmen": stimmen, "modell": "attrappe" if a.attrappe else MODELL,
            "pauseSatz": a.pause_satz, "pauseWechsel": a.pause_wechsel, "abschnitte": len(neu), "nur": a.nur or None}
    w2 = {**wahrheit, "durationSec": round(frames / sr0, 3), "segments": neu, "meta": meta}
    (aus / f"{wahrheit['id']}.truth.json").write_text(json.dumps(w2, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
    bericht = {"modell": meta["modell"], "stimmen": stimmen, "audioSek": round(frames / sr0, 1), "wanduhrSek": round(time.time() - t_start, 1),
               "rechenSekDieserLauf": round(rechen_s, 1), "erzeugtSekDieserLauf": round(erzeugt_s, 1),
               "rtfDieserLauf": round(rechen_s / erzeugt_s, 3) if erzeugt_s else None, "dateien": [nativ.name, ziel.name, f"{wahrheit['id']}.truth.json"]}
    (aus / "synthese.json").write_text(json.dumps(bericht, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
    print(json.dumps(bericht, ensure_ascii=False), flush=True)
    return 0


if __name__ == "__main__":
    sys.exit(main())
