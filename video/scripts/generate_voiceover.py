"""Generate costless per-scene neural voiceover via `uvx edge-tts` and emit exact frame timings."""

import json
import math
import os
import subprocess

VOICE = "en-US-AndrewMultilingualNeural"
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
        18,  # tail hold frames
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
        45,  # calm hold on closing card
    ),
]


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


def main():
    base_dir = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
    vo_dir = os.path.join(base_dir, "public", "vo")
    os.makedirs(vo_dir, exist_ok=True)

    timings = {}
    start_frame = 0

    for idx, (key, slug, text, tail_frames) in enumerate(SCENES):
        mp3_path = os.path.join(vo_dir, f"{slug}.mp3")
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
            ],
            check=True,
        )
        dur_sec = probe_duration(mp3_path)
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
