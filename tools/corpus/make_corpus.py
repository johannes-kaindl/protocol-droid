# /// script
# requires-python = ">=3.10"
# dependencies = ["pyarrow", "numpy", "scipy", "soundfile"]
# ///
"""Prüfkorpus v1 für Protocol Droid: synthetische Gespräche aus VoxPopuli-Äußerungen (CC0).

Aufruf:  uv run tools/corpus/make_corpus.py [--nur K1,L1] [--ausgabe DIR]
Ablage:  $PD_CORPUS_DIR (Vorgabe ~/.cache/protocol-droid-corpus/v1/); Quelldateien unter ../src/.
Rezept:  recipe-v1.json (Tabelle des Messvertrags, Seeds, Bauregeln).

Je Gespräch entstehen <id>.wav (16 kHz, mono, 16 bit) und <id>.truth.json; SHA256SUMS fasst alle
Dateien des Ordners zusammen. Gleiches Rezept + gleiche Quelldateien ergeben byte-gleiche Dateien.
"""
from __future__ import annotations

import argparse
import hashlib
import io
import json
import math
import os
import random
import sys
import urllib.request
from pathlib import Path

import numpy as np
import pyarrow.parquet as pq
import soundfile as sf
from scipy.signal import lfilter

HERE = Path(__file__).resolve().parent
RECIPE = json.loads((HERE / "recipe-v1.json").read_text(encoding="utf-8"))
SR = RECIPE["build"]["sampleRate"]
REV = RECIPE["source"]["revision"]
HF = f"https://huggingface.co/datasets/{RECIPE['source']['dataset']}/resolve/{REV}"

OUT_DIR = Path(os.environ.get("PD_CORPUS_DIR", "~/.cache/protocol-droid-corpus/v1")).expanduser()
SRC_DIR = Path(os.environ.get("PD_CORPUS_SRC", "~/.cache/protocol-droid-corpus/src")).expanduser()

# Pinkfilter 3. Ordnung (1/f-Näherung), auf Weiß angewandt.
PINK_B = [0.049922035, -0.095993537, 0.050612699, -0.004408786]
PINK_A = [1.0, -2.494956002, 2.017265875, -0.522189400]


def log(msg: str) -> None:
    print(msg, file=sys.stderr, flush=True)


def fetch(rel: str) -> Path:
    path = SRC_DIR / rel
    if path.exists():
        return path
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(".part")
    log(f"lade {rel} ...")
    urllib.request.urlretrieve(f"{HF}/{rel}", tmp)
    tmp.rename(path)
    return path


def index_of(rel: str) -> list[dict]:
    """Zeilenindex einer Parquet-Datei (ohne Audio-Bytes im Ergebnis), zwischengespeichert."""
    path = fetch(rel)
    cache = SRC_DIR / (rel.replace("/", "__") + f".{REV[:8]}.index.json")
    if cache.exists():
        return json.loads(cache.read_text(encoding="utf-8"))
    log(f"indexiere {rel} ...")
    rows: list[dict] = []
    pf = pq.ParquetFile(path)
    n = 0
    for batch in pf.iter_batches(batch_size=128, columns=["audio", "speaker_id", "audio_id", "raw_text"]):
        for a, spk, aid, txt in zip(
            batch.column("audio").to_pylist(),
            batch.column("speaker_id").to_pylist(),
            batch.column("audio_id").to_pylist(),
            batch.column("raw_text").to_pylist(),
        ):
            info = sf.info(io.BytesIO(a["bytes"]))
            rows.append({"file": rel, "row": n, "speaker": spk, "audioId": aid, "dur": info.duration, "text": txt})
            n += 1
    cache.write_text(json.dumps(rows), encoding="utf-8")
    return rows


def load_audio(rel: str, wanted: dict[int, dict]) -> dict[str, np.ndarray]:
    """Liest genau die Zeilen `wanted` (Zeilennummer → Indexeintrag) als float32."""
    out: dict[str, np.ndarray] = {}
    pf = pq.ParquetFile(fetch(rel))
    n = 0
    for batch in pf.iter_batches(batch_size=128, columns=["audio"]):
        for a in batch.column("audio").to_pylist():
            if n in wanted:
                data, sr = sf.read(io.BytesIO(a["bytes"]), dtype="float32", always_2d=False)
                if sr != SR or data.ndim != 1:
                    raise SystemExit(f"{rel}[{n}]: erwartet 16 kHz mono, bekam {sr} Hz {data.shape}")
                out[wanted[n]["audioId"]] = data
            n += 1
    return out


def rms(x: np.ndarray) -> float:
    return float(np.sqrt(np.mean(np.square(x, dtype=np.float64)))) if x.size else 0.0


def build(conv: dict) -> tuple[np.ndarray, dict]:
    pool_files = RECIPE["pools"][conv["pool"]]
    rows = [r for f in pool_files for r in index_of(f) if r["speaker"] not in ("None", "", None)]
    by_speaker: dict[str, list[dict]] = {}
    for r in sorted(rows, key=lambda r: (r["file"], r["row"])):
        by_speaker.setdefault(r["speaker"], []).append(r)
    total = {s: sum(r["dur"] for r in lst) for s, lst in by_speaker.items()}

    rng = random.Random(conv["seed"])
    nprng = np.random.default_rng(conv["seed"])
    n = conv["speakers"]
    need = conv["durationSec"] * 0.96 / n
    ranked = sorted(total, key=lambda s: (-total[s], s))
    eligible = [s for s in ranked if total[s] >= need * 1.1]
    if len(eligible) < n:
        if not conv["allowReuse"]:
            raise SystemExit(f"{conv['id']}: nur {len(eligible)} Sprecher mit {need*1.1:.0f} s Material im Pool, gebraucht {n}")
        eligible = ranked[: max(n, min(len(ranked), 3 * n))]
    chosen = sorted(rng.sample(sorted(eligible), n))
    labels = {s: f"S{i + 1}" for i, s in enumerate(chosen)}
    log(f"{conv['id']}: Sprecher {chosen}, Material {[round(total[s]) for s in chosen]} s, Bedarf je {need:.0f} s")

    # Äußerungslisten je Sprecher, gemischt
    lists: dict[str, list[dict]] = {}
    for s in chosen:
        lst = list(by_speaker[s])
        rng.shuffle(lst)
        lists[s] = lst
    reuse = {s: 0 for s in chosen}
    pos = {s: 0 for s in chosen}
    remaining = {s: total[s] for s in chosen}

    # Audio der gewählten Sprecher laden
    wanted_by_file: dict[str, dict[int, dict]] = {}
    for s in chosen:
        for r in by_speaker[s]:
            wanted_by_file.setdefault(r["file"], {})[r["row"]] = r
    audio: dict[str, np.ndarray] = {}
    for f, wanted in wanted_by_file.items():
        audio.update(load_audio(f, wanted))

    lo_off, hi_off = RECIPE["build"]["speakerOffsetDb"]
    offset_db = {s: rng.uniform(lo_off, hi_off) for s in chosen}
    target_rms = 10 ** (RECIPE["build"]["speechLevelDbfsRms"] / 20)

    def next_utterance(s: str) -> dict | None:
        if pos[s] >= len(lists[s]):
            if not conv["allowReuse"]:
                return None
            rng.shuffle(lists[s])
            pos[s] = 0
            reuse[s] += 1
            remaining[s] = total[s]
        r = lists[s][pos[s]]
        pos[s] += 1
        remaining[s] -= r["dur"]
        return r

    duration = conv["durationSec"]
    cap = int((duration + 120) * SR)
    mix = np.zeros(cap, dtype=np.float32)
    segments: list[dict] = []
    bl, bh = RECIPE["build"]["beitragUtterances"]
    gl, gh = RECIPE["build"]["gapBetweenBeitraegeSec"]
    il, ih = RECIPE["build"]["gapWithinBeitragSec"]
    ol, oh = RECIPE["build"]["overlapSec"]
    cursor = 0.0  # Ende des letzten Beitrags
    overlap_total = 0.0
    prev_speaker: str | None = None
    prev_last_dur = 0.0
    uid = 0
    while cursor < duration:
        candidates = [s for s in chosen if s != prev_speaker and (conv["allowReuse"] or pos[s] < len(lists[s]))]
        if not candidates:
            candidates = [s for s in chosen if conv["allowReuse"] or pos[s] < len(lists[s])]
        if not candidates:
            raise SystemExit(f"{conv['id']}: Material erschöpft bei {cursor:.0f} s von {duration} s")
        weights = [max(remaining[s], 1.0) for s in candidates]
        speaker = rng.choices(candidates, weights=weights, k=1)[0]
        count = rng.randint(bl, bh)
        # Beginn dieses Beitrags
        if prev_speaker is None:
            start = 0.0
        elif cursor > 0 and overlap_total / cursor < conv["overlap"]:
            ov = min(rng.uniform(ol, oh), prev_last_dur * 0.6)
            start = max(0.0, cursor - ov)
            overlap_total += cursor - start
        else:
            start = cursor + rng.uniform(gl, gh)
        t = start
        last_dur = 0.0
        for k in range(count):
            r = next_utterance(speaker)
            if r is None:
                break
            clip = audio[r["audioId"]]
            c_rms = rms(clip)
            gain = (target_rms / c_rms if c_rms > 0 else 1.0) * 10 ** (offset_db[speaker] / 20)
            a = int(round(t * SR))
            b = a + clip.shape[0]
            if b > cap:
                break
            mix[a:b] += (clip * gain).astype(np.float32)
            segments.append({
                "start": a / SR, "end": b / SR, "speaker": labels[speaker],
                "text": r["text"], "utteranceId": r["audioId"],
            })
            uid += 1
            last_dur = clip.shape[0] / SR
            t = b / SR + (rng.uniform(il, ih) if k < count - 1 else 0.0)
        if t <= start:
            break
        cursor = max(cursor, t)
        prev_speaker = speaker
        prev_last_dur = last_dur

    n_out = int(duration * SR)
    mix = mix[:n_out]
    segments = [dict(s, end=min(s["end"], duration)) for s in segments if s["start"] < duration - 0.5]
    segments.sort(key=lambda s: (s["start"], s["speaker"]))

    # Störgeräusch relativ zum Sprach-RMS (nur über Sprachzeit gemessen)
    if conv["snrDb"] is not None:
        active = np.zeros(n_out, dtype=bool)
        for s in segments:
            active[int(s["start"] * SR): int(s["end"] * SR)] = True
        speech_rms = rms(mix[active]) if active.any() else rms(mix)
        noise_rms = speech_rms / 10 ** (conv["snrDb"] / 20)
        zi = np.zeros(max(len(PINK_A), len(PINK_B)) - 1)
        noise = np.empty(n_out, dtype=np.float32)
        block = 1 << 20
        for i in range(0, n_out, block):
            white = nprng.standard_normal(min(block, n_out - i))
            y, zi = lfilter(PINK_B, PINK_A, white, zi=zi)
            noise[i: i + y.shape[0]] = y
        noise *= np.float32(noise_rms / max(rms(noise), 1e-12))
        mix += noise

    peak = float(np.max(np.abs(mix))) if mix.size else 0.0
    if peak > 0.95:
        mix *= np.float32(0.95 / peak)

    # gemessener Überlappungsanteil und Sprechzeit
    grid = np.zeros((n, int(math.ceil(duration * 100))), dtype=np.uint8)
    idx = {labels[s]: i for i, s in enumerate(chosen)}
    for s in segments:
        grid[idx[s["speaker"]], int(s["start"] * 100): int(s["end"] * 100)] = 1
    active_cells = grid.sum(axis=0)
    truth = {
        "id": conv["id"], "lang": conv["lang"], "durationSec": duration,
        "speakers": [labels[s] for s in chosen],
        "segments": [dict(s, start=round(s["start"], 3), end=round(s["end"], 3)) for s in segments],
        "meta": {
            "recipeVersion": RECIPE["version"], "seed": conv["seed"], "snrDb": conv["snrDb"],
            "overlapTarget": conv["overlap"], "overlapShare": round(float((active_cells >= 2).sum() / grid.shape[1]), 4),
            "speechShare": round(float((active_cells >= 1).sum() / grid.shape[1]), 4),
            "sourceSpeakers": {labels[s]: s for s in chosen},
            "reuse": {labels[s]: reuse[s] for s in chosen},
            "datasetRevision": REV, "license": RECIPE["source"]["license"],
        },
    }
    return mix, truth


def write_sums() -> None:
    lines = []
    for p in sorted(OUT_DIR.iterdir()):
        if p.name == "SHA256SUMS" or p.suffix not in (".wav", ".json"):
            continue
        h = hashlib.sha256()
        with p.open("rb") as fh:
            for chunk in iter(lambda: fh.read(1 << 20), b""):
                h.update(chunk)
        lines.append(f"{h.hexdigest()}  {p.name}")
    (OUT_DIR / "SHA256SUMS").write_text("\n".join(lines) + "\n", encoding="utf-8")


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--nur", default="", help="Kommaliste von IDs, z. B. K1,L1")
    args = ap.parse_args()
    only = {x for x in args.nur.split(",") if x}
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    for conv in RECIPE["conversations"]:
        if only and conv["id"] not in only:
            continue
        mix, truth = build(conv)
        pcm = np.clip(np.round(mix * 32767.0), -32768, 32767).astype(np.int16)
        sf.write(OUT_DIR / f"{conv['id']}.wav", pcm, SR, subtype="PCM_16", format="WAV")
        (OUT_DIR / f"{conv['id']}.truth.json").write_text(
            json.dumps(truth, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
        m = truth["meta"]
        log(f"{conv['id']}: {len(pcm) / SR:.1f} s, {len(truth['segments'])} Äußerungen, Überlappung {m['overlapShare']}, Sprache {m['speechShare']}, Wiederverwendung {m['reuse']}")
    write_sums()


if __name__ == "__main__":
    main()
