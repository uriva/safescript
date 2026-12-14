"""Generate a subtle, calm-sharp ambient soundtrack + UI beat chimes synced to any vo-timings JSON."""

import argparse
import json
import math
import os
import struct
import wave

SAMPLE_RATE = 48000


def add_sine_pluck(buf_l, buf_r, num_samples, t_sec, freq, duration, amp, pan=0.0):
    start = int(t_sec * SAMPLE_RATE)
    length = int(duration * SAMPLE_RATE)
    l_gain = math.cos((pan + 1) * math.pi / 4)
    r_gain = math.sin((pan + 1) * math.pi / 4)
    for i in range(length):
        idx = start + i
        if idx < 0 or idx >= num_samples:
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


def add_soft_thump(buf_l, buf_r, num_samples, t_sec, amp=0.055):
    start = int(t_sec * SAMPLE_RATE)
    length = int(0.18 * SAMPLE_RATE)
    for i in range(length):
        idx = start + i
        if idx < 0 or idx >= num_samples:
            continue
        dt = i / SAMPLE_RATE
        freq = 110.0 * math.exp(-dt * 10.0) + 46.0
        env = min(1.0, dt / 0.005) * math.exp(-dt * 18.0)
        s = math.sin(2 * math.pi * freq * dt) * env * amp
        buf_l[idx] += s
        buf_r[idx] += s


def main():
    base_dir = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
    parser = argparse.ArgumentParser()
    parser.add_argument("--timings", default=os.path.join(base_dir, "src", "vo-timings.json"))
    parser.add_argument("--out", default=os.path.join(base_dir, "public", "soundtrack.wav"))
    args = parser.parse_args()

    with open(args.timings, "r") as f:
        timings = json.load(f)

    fps = timings["fps"]
    total_frames = timings["totalFrames"]
    total_seconds = total_frames / fps
    num_samples = int(total_seconds * SAMPLE_RATE)
    scene_starts = [s["startFrame"] for s in timings["scenes"].values()]

    buf_l = [0.0] * num_samples
    buf_r = [0.0] * num_samples

    q = total_seconds / 4.0
    chords = [
        (0.0, q, [146.83, 220.00, 329.63, 440.00]),
        (q, 2 * q, [130.81, 196.00, 293.66, 392.00]),
        (2 * q, 3 * q, [110.00, 164.81, 246.94, 329.63]),
        (3 * q, total_seconds, [146.83, 220.00, 293.66, 369.99]),
    ]

    for c_start, c_end, freqs in chords:
        s0 = int(c_start * SAMPLE_RATE)
        s1 = min(num_samples, int((c_end + 1.6) * SAMPLE_RATE))
        for idx in range(s0, s1):
            t = idx / SAMPLE_RATE
            fade_in = min(1.0, max(0.0, (t - c_start) / 1.6))
            fade_out = min(1.0, max(0.0, (c_end + 1.4 - t) / 1.6))
            global_fade_in = min(1.0, t / 1.0)
            global_fade_out = min(1.0, max(0.0, (total_seconds - t) / 1.8))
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

    for s_frame in scene_starts[1:]:
        add_soft_thump(buf_l, buf_r, num_samples, s_frame / fps, amp=0.055)

    # Subtle confirmation chimes on middle scenes & closing end card
    if len(scene_starts) >= 7:
        add_sine_pluck(buf_l, buf_r, num_samples, (scene_starts[3] + 52) / fps, 659.25, 0.35, 0.045, pan=-0.2)
        add_sine_pluck(buf_l, buf_r, num_samples, (scene_starts[3] + 68) / fps, 440.00, 0.35, 0.045, pan=0.2)
        add_sine_pluck(buf_l, buf_r, num_samples, (scene_starts[4] + 74) / fps, 587.33, 0.40, 0.045, pan=0.0)
        add_sine_pluck(buf_l, buf_r, num_samples, (scene_starts[6] + 16) / fps, 587.33, 0.9, 0.052, pan=-0.15)
        add_sine_pluck(buf_l, buf_r, num_samples, (scene_starts[6] + 20) / fps, 880.00, 1.1, 0.042, pan=0.15)

    os.makedirs(os.path.dirname(args.out), exist_ok=True)
    with wave.open(args.out, "wb") as wf:
        wf.setnchannels(2)
        wf.setsampwidth(2)
        wf.setframerate(SAMPLE_RATE)
        frames = bytearray()
        for i in range(num_samples):
            cl = max(-0.95, min(0.95, buf_l[i]))
            cr = max(-0.95, min(0.95, buf_r[i]))
            frames.extend(struct.pack("<hh", int(cl * 32767), int(cr * 32767)))
        wf.writeframes(frames)
    print(f"Wrote {args.out} ({total_seconds:.2f}s, {num_samples} samples)")


if __name__ == "__main__":
    main()
