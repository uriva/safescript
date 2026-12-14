"""Generate a subtle, calm-sharp ambient soundtrack + UI beat chimes synced to vo-timings.json."""

import json
import math
import os
import struct
import wave

SAMPLE_RATE = 48000
BASE_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
with open(os.path.join(BASE_DIR, "src", "vo-timings.json"), "r") as f:
    TIMINGS = json.load(f)

FPS = TIMINGS["fps"]
TOTAL_FRAMES = TIMINGS["totalFrames"]
TOTAL_SECONDS = TOTAL_FRAMES / FPS
NUM_SAMPLES = int(TOTAL_SECONDS * SAMPLE_RATE)

SCENE_KEYS = [
    "question",
    "results",
    "flatterCode",
    "effectsDi",
    "staticProofs",
    "cachedTests",
    "endCard",
]
SCENE_STARTS = [TIMINGS["scenes"][k]["startFrame"] for k in SCENE_KEYS]


def add_sine_pluck(buf_l, buf_r, t_sec, freq, duration, amp, pan=0.0):
    start = int(t_sec * SAMPLE_RATE)
    length = int(duration * SAMPLE_RATE)
    l_gain = math.cos((pan + 1) * math.pi / 4)
    r_gain = math.sin((pan + 1) * math.pi / 4)
    for i in range(length):
        idx = start + i
        if idx < 0 or idx >= NUM_SAMPLES:
            continue
        dt = i / SAMPLE_RATE
        attack = min(1.0, dt / 0.004)
        decay = math.exp(-dt * (6.5 / duration))
        val = (
            math.sin(2 * math.pi * freq * dt) * 0.75
            + math.sin(2 * math.pi * freq * 2.0 * dt) * 0.20 * math.exp(-dt * 12)
            + math.sin(2 * math.pi * freq * 3.0 * dt) * 0.05 * math.exp(-dt * 18)
        )
        sample = val * attack * decay * amp
        buf_l[idx] += sample * l_gain
        buf_r[idx] += sample * r_gain


def add_soft_thump(buf_l, buf_r, t_sec, amp=0.06):
    start = int(t_sec * SAMPLE_RATE)
    length = int(0.18 * SAMPLE_RATE)
    for i in range(length):
        idx = start + i
        if idx < 0 or idx >= NUM_SAMPLES:
            continue
        dt = i / SAMPLE_RATE
        freq = 110.0 * math.exp(-dt * 10.0) + 46.0
        env = min(1.0, dt / 0.005) * math.exp(-dt * 18.0)
        s = math.sin(2 * math.pi * freq * dt) * env * amp
        buf_l[idx] += s
        buf_r[idx] += s


def main():
    buf_l = [0.0] * NUM_SAMPLES
    buf_r = [0.0] * NUM_SAMPLES

    # Warm minimal major9 ambient progression spanning full voiced duration
    q = TOTAL_SECONDS / 4.0
    chords = [
        (0.0, q, [146.83, 220.00, 329.63, 440.00]),
        (q, 2 * q, [130.81, 196.00, 293.66, 392.00]),
        (2 * q, 3 * q, [110.00, 164.81, 246.94, 329.63]),
        (3 * q, TOTAL_SECONDS, [146.83, 220.00, 293.66, 369.99]),
    ]

    for c_start, c_end, freqs in chords:
        s0 = int(c_start * SAMPLE_RATE)
        s1 = min(NUM_SAMPLES, int((c_end + 1.6) * SAMPLE_RATE))
        for idx in range(s0, s1):
            t = idx / SAMPLE_RATE
            fade_in = min(1.0, max(0.0, (t - c_start) / 1.6))
            fade_out = min(1.0, max(0.0, (c_end + 1.4 - t) / 1.6))
            global_fade_in = min(1.0, t / 1.0)
            global_fade_out = min(1.0, max(0.0, (TOTAL_SECONDS - t) / 1.8))
            env = fade_in * fade_out * global_fade_in * global_fade_out
            lfo = 0.85 + 0.15 * math.sin(2 * math.pi * 0.16 * t)
            sl = 0.0
            sr = 0.0
            for j, f in enumerate(freqs):
                detune = 1.0 + (j - 1.5) * 0.0012
                sl += math.sin(2 * math.pi * f * t) * 0.015
                sr += math.sin(2 * math.pi * f * detune * t + 0.4) * 0.015
            buf_l[idx] += sl * env * lfo
            buf_r[idx] += sr * env * lfo

    # Scene cut thumps
    for s_frame in SCENE_STARTS[1:]:
        add_soft_thump(buf_l, buf_r, s_frame / FPS, amp=0.055)

    # Scene 1 strikethrough soft ticks
    for i in range(6):
        add_sine_pluck(
            buf_l, buf_r, (SCENE_STARTS[0] + 48 + i * 4) / FPS,
            320 + i * 28, 0.09, 0.025, pan=-0.2 + i * 0.08
        )

    # Scene 2 metric badges
    add_sine_pluck(buf_l, buf_r, (SCENE_STARTS[1] + 50) / FPS, 587.33, 0.35, 0.048, pan=-0.25)
    add_sine_pluck(buf_l, buf_r, (SCENE_STARTS[1] + 64) / FPS, 659.25, 0.40, 0.052, pan=0.25)

    # Scene 5 PROVEN chimes
    for pf, note in zip([42, 60, 78, 96, 114], [587.33, 659.25, 739.99, 880.00, 1174.66]):
        add_sine_pluck(buf_l, buf_r, (SCENE_STARTS[4] + pf) / FPS, note, 0.45, 0.045)

    # Scene 6 cached test ticks
    for offset, note in [(52, 659.25), (64, 739.99), (80, 587.33), (102, 880.00)]:
        add_sine_pluck(buf_l, buf_r, (SCENE_STARTS[5] + offset) / FPS, note, 0.30, 0.042, pan=0.1)

    # Scene 7 end card chime
    add_sine_pluck(buf_l, buf_r, (SCENE_STARTS[6] + 16) / FPS, 587.33, 0.9, 0.052, pan=-0.15)
    add_sine_pluck(buf_l, buf_r, (SCENE_STARTS[6] + 20) / FPS, 880.00, 1.1, 0.042, pan=0.15)

    out_dir = os.path.join(BASE_DIR, "public")
    os.makedirs(out_dir, exist_ok=True)
    out_path = os.path.join(out_dir, "soundtrack.wav")
    with wave.open(out_path, "wb") as wf:
        wf.setnchannels(2)
        wf.setsampwidth(2)
        wf.setframerate(SAMPLE_RATE)
        frames = bytearray()
        for i in range(NUM_SAMPLES):
            cl = max(-0.95, min(0.95, buf_l[i]))
            cr = max(-0.95, min(0.95, buf_r[i]))
            frames.extend(struct.pack("<hh", int(cl * 32767), int(cr * 32767)))
        wf.writeframes(frames)
    print(f"Wrote {out_path} ({TOTAL_SECONDS:.2f}s, {NUM_SAMPLES} samples)")


if __name__ == "__main__":
    main()
