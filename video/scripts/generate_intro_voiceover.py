"""Generate costless monolingual neural voiceover + VTT subtitle cues for SafeScriptIntro."""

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
LEAD_IN_FRAMES = 9

SCENES = [
    (
        "whatIs",
        "01-what-is",
        "SafeScript is a programming language for AI agents that does not require code review. "
        "It looks like stripped down TypeScript, runs in process with zero VM overhead, "
        "and proves what code can do before a single line runs.",
        18,
    ),
    (
        "problem",
        "02-problem",
        "When agents run untrusted code, three things go wrong. "
        "Poisoned dependencies, prompt injections, and rogue agent skills. "
        "Containers and domain allowlists cannot stop a script from leaking your API key to an allowed host.",
        18,
    ),
    (
        "signature",
        "03-signature",
        "SafeScript solves this by giving up Turing completeness. "
        "No unbounded loops, no recursion, no dynamic imports. "
        "Because of that, the compiler computes an exact static signature for every function: "
        "every host, every secret, every data flow, and guaranteed termination.",
        18,
    ),
    (
        "dataflow",
        "04-dataflow",
        "So instead of reviewing code, you review a policy. "
        "Both scripts call Resend and Slack. Order ID is allowed to reach Slack, API key is not. "
        "Slip the key into one field, even inside a hidden branch, and SafeScript rejects it before a single request leaves.",
        18,
    ),
    (
        "supplyChain",
        "05-supply-chain",
        "Imports pin both the normalized AST hash and exact transitive permissions. "
        "If a dependency silently starts calling a new host or leaking a secret, the build fails immediately. "
        "Supply chain attacks simply cannot sneak through.",
        18,
    ),
    (
        "awesome",
        "06-awesome",
        "And it is not just for toy scripts. "
        "It transpiles cleanly to TypeScript and Python, mocks any effect with override, "
        "skips unchanged deterministic tests, and made two real backends twenty five to thirty five percent smaller.",
        18,
    ),
    (
        "outro",
        "07-outro",
        "SafeScript. Never review the code. Review the policy.",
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
        text = re.sub(r"\s+", " ", " ".join(text_lines)).strip()
        if text:
            cues.append(
                {
                    "startFrame": lead_in_frames + round(start_sec * FPS),
                    "endFrame": lead_in_frames + math.ceil(end_sec * FPS),
                    "text": text,
                }
            )

    split_cues = []
    for cue in cues:
        words = cue["text"].split()
        if len(cue["text"]) > 68 and len(words) >= 6:
            mid = len(words) // 2
            left = " ".join(words[:mid])
            right = " ".join(words[mid:])
            dur = max(1, cue["endFrame"] - cue["startFrame"])
            mid_frame = cue["startFrame"] + round(
                dur * (len(left) / max(1, len(left) + len(right)))
            )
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
            mid_frame = prev["startFrame"] + round(
                dur * (len(left) / max(1, len(left) + len(right)))
            )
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
    vo_dir = os.path.join(base_dir, "public", "vo-intro")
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
            "file": f"vo-intro/{slug}.mp3",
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
    out_json = os.path.join(base_dir, "src", "vo-intro-timings.json")
    with open(out_json, "w") as f:
        json.dump(summary, f, indent=2)
        f.write("\n")

    print(json.dumps(summary, indent=2))


if __name__ == "__main__":
    main()
