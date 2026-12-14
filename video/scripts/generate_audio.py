"""Generate a subtle, calm-sharp ambient soundtrack + UI beat chimes synced to SafeScriptExplainer."""

import math
import os
import struct
import wave

SAMPLE_RATE = 48000
FPS = 30
TRANSITION = 12
DURATIONS = [165, 210, 240, 210, 225, 195, 180]
TOTAL_FRAMES = sum(DURATIONS) - 6 * TRANSITION  # 1353 frames = 45.1s
TOTAL_SECONDS = TOTAL_FRAMES / FPS
NUM_SAMPLES = int(TOTAL_SECONDS * SAMPLE_RATE)

# Compute exact scene start frames
SCENE_STARTS = []
cur = 0
for i, d in enumerate(DURATIONS):
    SCENE_STARTS.append(cur)
    cur += d - TRANSITION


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
        # Crisp 4ms attack, smooth exponential decay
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


def add_soft_thump(buf_l, buf_r, t_sec, amp=0.07):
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

    # 1. Warm, minimal ambient pad (D2, A2, E3, F#3 -> calm technical major9)
    chords = [
        (0.0, 12.0, [146.83, 220.00, 329.63, 440.00]),   # Dsus2
        (12.0, 26.5, [130.81, 196.00, 293.66, 392.00]),  # Csus2
        (26.5, 39.5, [110.00, 164.81, 246.94, 329.63]),  # Asus2
        (39.5, TOTAL_SECONDS, [146.83, 220.00, 293.66, 369.99]),  # D major resolution
    ]

    for c_start, c_end, freqs in chords:
        s0 = int(c_start * SAMPLE_RATE)
        s1 = min(NUM_SAMPLES, int((c_end + 1.4) * SAMPLE_RATE))
        for idx in range(s0, s1):
            t = idx / SAMPLE_RATE
            fade_in = min(1.0, max(0.0, (t - c_start) / 1.4))
            fade_out = min(1.0, max(0.0, (c_end + 1.2 - t) / 1.4))
            global_fade_in = min(1.0, t / 1.0)
            global_fade_out = min(1.0, max(0.0, (TOTAL_SECONDS - t) / 1.8))
            env = fade_in * fade_out * global_fade_in * global_fade_out
            # Gentle 0.18 Hz stereo shimmer
            lfo = 0.85 + 0.15 * math.sin(2 * math.pi * 0.18 * t)
            sl = 0.0
            sr = 0.0
            for j, f in enumerate(freqs):
                detune = 1.0 + (j - 1.5) * 0.0012
                sl += math.sin(2 * math.pi * f * t) * 0.016
                sr += math.sin(2 * math.pi * f * detune * t + 0.4) * 0.016
            buf_l[idx] += sl * env * lfo
            buf_r[idx] += sr * env * lfo

    # 2. Subtle transition thumps on each scene cut
    for s_frame in SCENE_STARTS[1:]:
        add_soft_thump(buf_l, buf_r, s_frame / FPS, amp=0.055)

    # 3. Scene 1 strikethrough soft ticks
    for i in range(6):
        add_sine_pluck(
            buf_l, buf_r, (SCENE_STARTS[0] + 48 + i * 4) / FPS,
            320 + i * 28, 0.09, 0.025, pan=-0.2 + i * 0.08
        )

    # 4. Scene 2 metric badges (-25%, -35%)
    add_sine_pluck(buf_l, buf_r, (SCENE_STARTS[1] + 50) / FPS, 587.33, 0.35, 0.05, pan=-0.25)
    add_sine_pluck(buf_l, buf_r, (SCENE_STARTS[1] + 64) / FPS, 659.25, 0.40, 0.055, pan=0.25)

    # 5. Scene 5 static proof PROVEN chimes (ascending D major pentatonic)
    proof_frames = [42, 60, 78, 96, 114]
    proof_notes = [587.33, 659.25, 739.99, 880.00, 1174.66]
    for pf, note in zip(proof_frames, proof_notes):
        add_sine_pluck(
            buf_l, buf_r, (SCENE_STARTS[4] + pf) / FPS,
            note, 0.45, 0.048, pan=0.0
        )

    # 6. Scene 6 cached test ticks
    for offset, note in [(52, 659.25), (64, 739.99), (80, 587.33), (102, 880.00)]:
        add_sine_pluck(
            buf_l, buf_r, (SCENE_STARTS[5] + offset) / FPS,
            note, 0.30, 0.045, pan=0.1
        )

    # 7. Scene 7 end card chime
    add_sine_pluck(buf_l, buf_r, (SCENE_STARTS[6] + 16) / FPS, 587.33, 0.9, 0.055, pan=-0.15)
    add_sine_pluck(buf_l, buf_r, (SCENE_STARTS[6] + 20) / FPS, 880.00, 1.1, 0.045, pan=0.15)

    # Write 16-bit PCM WAV
    out_dir = os.path.join(os.path.dirname(__file__), "..", "public")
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
