"""Generate costless per-scene monolingual neural voiceover + VTT subtitle cues via `uvx edge-tts`."""

import concurrent.futures
import json
import math
import os
import re
import subprocess
import time

VOICE = "en-US-AndrewNeural"
RATE = "+12%"
FPS = 30
TRANSITION_FRAMES = 12
LEAD_IN_FRAMES = 9  # 0.3s beat before speech starts

SCENES = [
    (
        "question",
        "01-question",
        "Does removing half the language make real backends simpler? "
        "No loops, no recursion, no try catch, no async await. "
        "We rewrote two production TypeScript backends into SafeScript to find out.",
        18,
    ),
    (
        "results",
        "02-results",
        "Both got twenty five to thirty five percent smaller, including the TypeScript host wrapper. "
        "Fifty four HTTP handlers, zero try catch blocks, zero async keywords, and zero loops.",
        18,
    ),
    (
        "flatterCode",
        "03-flatter",
        "The noise disappears because ops like HTTP request and JSON parse return ok values instead of throwing. "
        "Bounded reduce replaces mutable loops, and code reads synchronously while running in parallel.",
        18,
    ),
    (
        "effectsDi",
        "04-effects",
        "Dependency injection also gets way cleaner. No threading a context object down every helper. "
        "In tests, every run gets an isolated database, mock fetch, and frozen clock, "
        "or you swap any op transitively with override.",
        18,
    ),
    (
        "staticProofs",
        "05-proofs",
        "And least privilege moves from code review to a startup check. "
        "Across all fifty four handlers, SafeScript statically proves read only routes never write, "
        "API keys stay in the host, and webhook secrets never leak.",
        18,
    ),
    (
        "cachedTests",
        "06-cache",
        "Finally, because there are no hidden globals, deterministic and mocked tests cache by normalized call graph hash. "
        "Edit one function, and SafeScript skips every unchanged test.",
        18,
    ),
    (
        "endCard",
        "07-endcard",
        "SafeScript. Less code, provable least privilege, zero VM overhead.",
        45,
    ),
]

VTT_TIME_RE = re.compile(
    r"(\d{2}):(\d{2}):(\d{2})[.,](\d{3})\s*-->\s*(\d{2}):(\d{2}):(\d{2})[.,](\d{3})"
)


def to_seconds(h, m, s, ms):
    return int(h) * 3600 + int(m) * 60 + int(s) + int(ms) / 1000.0


def parse_vtt_cues(vtt_path: str, lead_in_frames: int):
    with open(vtt_path, "r", encoding="utf-8") as f:
        raw = f.read()

    cues = []
    blocks = re.split(r"\r?\n\r?\n+", raw.strip())
    for block in blocks:
        lines = [ln.strip() for ln in block.splitlines() if ln.strip()]
        if not lines:
            continue
        match = None
        text_lines = []
        for ln in lines:
            if match is None:
                m = VTT_TIME_RE.search(ln)
                if m:
                    match = m
            else:
                text_lines.append(ln)
        if not match or not text_lines:
            continue
        start_sec = to_seconds(*match.groups()[:4])
        end_sec = to_seconds(*match.groups()[4:])
        text = " ".join(text_lines)
        text = re.sub(r"\s+", " ", text).strip()
        if text:
            cues.append(
                {
                    "startFrame": lead_in_frames + round(start_sec * FPS),
                    "endFrame": lead_in_frames + math.ceil(end_sec * FPS),
                    "text": text,
                }
            )

    # Split any long cues (>68 chars) cleanly at word midpoint proportional to length,
    # and merge tiny <=2-word orphan tail cues into the previous cue.
    split_cues = []
    for cue in cues:
        words = cue["text"].split()
        if len(cue["text"]) > 68 and len(words) >= 6:
            mid = len(words) // 2
            left = " ".join(words[:mid])
            right = " ".join(words[mid:])
            dur = max(1, cue["endFrame"] - cue["startFrame"])
            ratio = len(left) / max(1, len(left) + len(right))
            mid_frame = cue["startFrame"] + round(dur * ratio)
            split_cues.append(
                {"startFrame": cue["startFrame"], "endFrame": mid_frame, "text": left}
            )
            split_cues.append(
                {"startFrame": mid_frame, "endFrame": cue["endFrame"], "text": right}
            )
        else:
            split_cues.append(cue)

    if len(split_cues) >= 2 and len(split_cues[-1]["text"].split()) <= 2:
        prev = split_cues[-2]
        last = split_cues[-1]
        combined_words = (prev["text"] + " " + last["text"]).split()
        if len(prev["text"]) + len(last["text"]) + 1 <= 72:
            split_cues[-2] = {
                "startFrame": prev["startFrame"],
                "endFrame": last["endFrame"],
                "text": " ".join(combined_words),
            }
            split_cues.pop()
        else:
            mid = len(combined_words) // 2
            left = " ".join(combined_words[:mid])
            right = " ".join(combined_words[mid:])
            dur = max(1, last["endFrame"] - prev["startFrame"])
            mid_frame = prev["startFrame"] + round(dur * (len(left) / max(1, len(left) + len(right))))
            split_cues[-2] = {"startFrame": prev["startFrame"], "endFrame": mid_frame, "text": left}
            split_cues[-1] = {"startFrame": mid_frame, "endFrame": last["endFrame"], "text": right}

    return split_cues


def probe_duration(path: str) -> float:
    out = subprocess.check_output(
        [
            "ffprobe",
            "-v",
            "error",
            "-show_entries",
            "format=duration",
            "-of",
            "default=noprint_wrappers=1:nokey=1",
            path,
        ],
        text=True,
    ).strip()
    return float(out)


def generate_clip(args):
    slug, text, vo_dir = args
    mp3_path = os.path.join(vo_dir, f"{slug}.mp3")
    vtt_path = os.path.join(vo_dir, f"{slug}.vtt")
    last_err = None
    for attempt in range(4):
        try:
            subprocess.run(
                [
                    "uvx",
                    "edge-tts",
                    "--voice",
                    VOICE,
                    f"--rate={RATE}",
                    "--text",
                    text,
                    "--write-media",
                    mp3_path,
                    "--write-subtitles",
                    vtt_path,
                ],
                check=True,
            )
            dur_sec = probe_duration(mp3_path)
            cues = parse_vtt_cues(vtt_path, LEAD_IN_FRAMES)
            return slug, dur_sec, cues
        except subprocess.CalledProcessError as e:
            last_err = e
            time.sleep(1.5 * (attempt + 1))
    raise last_err


def main():
    base_dir = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
    vo_dir = os.path.join(base_dir, "public", "vo")
    os.makedirs(vo_dir, exist_ok=True)

    with concurrent.futures.ThreadPoolExecutor(max_workers=2) as pool:
        results = {
            slug: (dur, cues)
            for slug, dur, cues in pool.map(
                generate_clip,
                [(slug, text, vo_dir) for _, slug, text, _ in SCENES],
            )
        }

    timings = {}
    start_frame = 0

    for idx, (key, slug, _text, tail_frames) in enumerate(SCENES):
        dur_sec, cues = results[slug]
        audio_frames = math.ceil(dur_sec * FPS)
        overlap = TRANSITION_FRAMES if idx < len(SCENES) - 1 else 0
        total_scene_frames = LEAD_IN_FRAMES + audio_frames + tail_frames + overlap
        timings[key] = {
            "file": f"vo/{slug}.mp3",
            "durationSec": round(dur_sec, 3),
            "startFrame": start_frame,
            "startSec": round(start_frame / FPS, 2),
            "durationInFrames": total_scene_frames,
            "leadInFrames": LEAD_IN_FRAMES,
            "cues": cues,
        }
        start_frame += total_scene_frames - TRANSITION_FRAMES

    total_frames = (
        sum(t["durationInFrames"] for t in timings.values())
        - (len(SCENES) - 1) * TRANSITION_FRAMES
    )
    summary = {
        "voice": VOICE,
        "rate": RATE,
        "fps": FPS,
        "transitionFrames": TRANSITION_FRAMES,
        "totalFrames": total_frames,
        "totalSec": round(total_frames / FPS, 2),
        "scenes": timings,
    }
    out_json = os.path.join(base_dir, "src", "vo-timings.json")
    with open(out_json, "w") as f:
        json.dump(summary, f, indent=2)
        f.write("\n")

    print(json.dumps(summary, indent=2))


if __name__ == "__main__":
    main()
