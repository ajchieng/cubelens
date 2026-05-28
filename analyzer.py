from __future__ import annotations

import math
from pathlib import Path
from typing import Any

import cv2
import numpy as np


DEFAULT_RESIZE_WIDTH = 360


def analyze_video(video_path: str | Path) -> dict[str, Any]:
    """Analyze a speedcubing video using frame-to-frame motion only.

    The analyzer intentionally does not classify cube states or exact moves.
    It estimates solve timing, pauses, and turn cadence from aggregate motion.
    """

    path = Path(video_path)
    if not path.exists():
        raise FileNotFoundError(f"Video file does not exist: {path}")

    times, raw_motion, fps, duration = _extract_motion_scores(path)
    if not raw_motion:
        raise ValueError("Could not compute motion. The video needs at least two readable frames.")

    motion = np.asarray(raw_motion, dtype=np.float64)
    time_values = np.asarray(times, dtype=np.float64)

    smooth_window = max(1, int(round(fps * 0.15)))
    smoothed = _moving_average(motion, smooth_window)

    solve_start_idx, start_threshold = _detect_solve_start(smoothed, fps)
    solve_end_idx, end_threshold = _detect_solve_end(smoothed, fps, solve_start_idx)

    solve_start = float(time_values[solve_start_idx])
    solve_end = float(time_values[min(solve_end_idx, len(time_values) - 1)])
    if solve_end <= solve_start:
        solve_end = float(time_values[-1])
        solve_end_idx = len(time_values) - 1

    solve_duration = max(0.0, solve_end - solve_start)
    pauses, pause_threshold = _detect_pauses(
        smoothed,
        time_values,
        fps,
        solve_start_idx,
        solve_end_idx,
    )
    estimated_turns = _estimate_turns(smoothed, fps, solve_start_idx, solve_end_idx)
    estimated_tps = estimated_turns / solve_duration if solve_duration > 0 else 0.0

    feedback = _build_feedback(
        solve_start=solve_start,
        solve_end=solve_end,
        solve_duration=solve_duration,
        pauses=pauses,
        estimated_turns=estimated_turns,
        estimated_tps=estimated_tps,
    )

    return {
        "fps": float(fps),
        "duration": float(duration),
        "times": time_values.tolist(),
        "motion_scores": motion.tolist(),
        "smoothed_motion": smoothed.tolist(),
        "solve_start": solve_start,
        "solve_end": solve_end,
        "solve_duration": float(solve_duration),
        "pauses": pauses,
        "estimated_turns": int(estimated_turns),
        "estimated_tps": float(estimated_tps),
        "feedback": feedback,
        "start_threshold": float(start_threshold),
        "end_threshold": float(end_threshold),
        "pause_threshold": float(pause_threshold),
    }


def _extract_motion_scores(video_path: Path) -> tuple[list[float], list[float], float, float]:
    cap = cv2.VideoCapture(str(video_path))
    if not cap.isOpened():
        raise ValueError("OpenCV could not open this video. Try another file or codec.")

    try:
        fps = float(cap.get(cv2.CAP_PROP_FPS) or 0.0)
        if not math.isfinite(fps) or fps <= 1e-6:
            fps = 30.0

        metadata_frame_count = int(cap.get(cv2.CAP_PROP_FRAME_COUNT) or 0)

        ok, previous = cap.read()
        if not ok or previous is None:
            raise ValueError("OpenCV could not read frames from this video.")

        previous_gray = _prepare_frame(previous)
        times: list[float] = []
        scores: list[float] = []
        frame_index = 1

        while True:
            ok, frame = cap.read()
            if not ok or frame is None:
                break

            current_gray = _prepare_frame(frame)
            diff = cv2.absdiff(current_gray, previous_gray)
            scores.append(float(diff.mean()))
            times.append(frame_index / fps)

            previous_gray = current_gray
            frame_index += 1

        read_frame_count = frame_index
        frame_count = metadata_frame_count if metadata_frame_count > 0 else read_frame_count
        duration = max(float(frame_count / fps), times[-1] if times else 0.0)

        return times, scores, fps, duration
    finally:
        cap.release()


def _prepare_frame(frame: np.ndarray) -> np.ndarray:
    gray = cv2.cvtColor(frame, cv2.COLOR_BGR2GRAY)
    height, width = gray.shape[:2]
    if width <= 0 or height <= 0:
        raise ValueError("Encountered an invalid frame with no image data.")

    if width != DEFAULT_RESIZE_WIDTH:
        scale = DEFAULT_RESIZE_WIDTH / float(width)
        target_height = max(1, int(round(height * scale)))
        gray = cv2.resize(
            gray,
            (DEFAULT_RESIZE_WIDTH, target_height),
            interpolation=cv2.INTER_AREA,
        )

    return cv2.GaussianBlur(gray, (5, 5), 0)


def _moving_average(values: np.ndarray, window_size: int) -> np.ndarray:
    if values.size == 0:
        return values.copy()

    window = max(1, min(int(window_size), values.size))
    if window <= 1:
        return values.copy()

    left_pad = window // 2
    right_pad = window - 1 - left_pad
    padded = np.pad(values, (left_pad, right_pad), mode="edge")
    kernel = np.ones(window, dtype=np.float64) / window
    return np.convolve(padded, kernel, mode="valid")


def _detect_solve_start(smoothed: np.ndarray, fps: float) -> tuple[int, float]:
    mean = float(np.mean(smoothed))
    std = float(np.std(smoothed))
    threshold = mean + 1.5 * std
    p25 = float(np.percentile(smoothed, 25))
    p60 = float(np.percentile(smoothed, 60))
    p75 = float(np.percentile(smoothed, 75))
    robust_threshold = max(p60, float(np.median(smoothed) + 0.35 * (p75 - p25)))
    min_frames = max(1, int(math.ceil(0.25 * fps)))

    for candidate_threshold in (
        robust_threshold,
        p60,
        threshold,
        float(np.median(smoothed) + 0.5 * std),
    ):
        if candidate_threshold <= 0:
            continue

        mask = smoothed >= candidate_threshold
        idx = _first_sustained_region(mask, min_frames)
        if idx is not None:
            return idx, candidate_threshold

    first_active = int(np.argmax(smoothed))
    return first_active, threshold


def _detect_solve_end(smoothed: np.ndarray, fps: float, solve_start_idx: int) -> tuple[int, float]:
    mean = float(np.mean(smoothed))
    std = float(np.std(smoothed))
    start_threshold = mean + 1.5 * std
    idle_threshold = max(
        float(np.percentile(smoothed, 35)),
        float(np.median(smoothed) + 0.2 * std),
    )
    if start_threshold > 0:
        idle_threshold = min(idle_threshold, start_threshold * 0.75)

    min_quiet_frames = max(1, int(math.ceil(1.0 * fps)))
    min_active_frames = max(1, int(math.ceil(0.20 * fps)))
    min_solve_frames = max(1, int(math.ceil(0.50 * fps)))
    search_start = min(len(smoothed) - 1, solve_start_idx + min_solve_frames)

    after_start = smoothed[solve_start_idx:]
    active_threshold = max(
        idle_threshold * 1.15,
        float(np.percentile(after_start, 55)),
        float(np.median(after_start) + 0.25 * np.std(after_start)),
    )

    quiet_regions = _sustained_regions(
        smoothed <= idle_threshold,
        min_quiet_frames,
        start_index=search_start,
    )

    for quiet_start, quiet_end in quiet_regions:
        active_after_quiet = _first_sustained_region(
            smoothed >= active_threshold,
            min_active_frames,
            start_index=quiet_end + 1,
        )
        if active_after_quiet is None:
            return (
                _find_finish_event_idx(
                    smoothed,
                    solve_start_idx,
                    quiet_start,
                    fps,
                    idle_threshold,
                    active_threshold,
                ),
                idle_threshold,
            )

    active_mask = smoothed >= active_threshold
    for idx in range(len(smoothed) - 1, search_start - 1, -1):
        if active_mask[idx]:
            return min(idx + 1, len(smoothed) - 1), idle_threshold

    return len(smoothed) - 1, idle_threshold


def _find_finish_event_idx(
    smoothed: np.ndarray,
    solve_start_idx: int,
    quiet_start_idx: int,
    fps: float,
    idle_threshold: float,
    active_threshold: float,
) -> int:
    if quiet_start_idx <= solve_start_idx:
        return quiet_start_idx

    lookback_frames = max(1, int(math.ceil(1.75 * fps)))
    lookback_start = max(solve_start_idx, quiet_start_idx - lookback_frames)
    pre_quiet_motion = smoothed[solve_start_idx:quiet_start_idx]
    local_motion = smoothed[lookback_start:quiet_start_idx]
    finish_std = float(np.std(pre_quiet_motion))
    peak_floor = max(
        active_threshold,
        float(np.percentile(pre_quiet_motion, 72)),
        float(np.mean(pre_quiet_motion) + 0.35 * finish_std),
    )

    for idx in range(quiet_start_idx - 1, lookback_start - 1, -1):
        previous = smoothed[max(0, idx - 1)]
        next_value = smoothed[min(len(smoothed) - 1, idx + 1)]
        is_peak = smoothed[idx] >= previous and smoothed[idx] >= next_value
        if is_peak and smoothed[idx] >= peak_floor:
            return min(idx + 1, len(smoothed) - 1)

    activity_floor = max(
        idle_threshold * 1.2,
        float(np.percentile(local_motion, 55)),
        float(np.median(pre_quiet_motion) + 0.1 * finish_std),
    )

    for idx in range(quiet_start_idx - 1, lookback_start - 1, -1):
        if smoothed[idx] >= activity_floor:
            return min(idx + 1, len(smoothed) - 1)

    return quiet_start_idx


def _detect_pauses(
    smoothed: np.ndarray,
    times: np.ndarray,
    fps: float,
    solve_start_idx: int,
    solve_end_idx: int,
) -> tuple[list[dict[str, float]], float]:
    if solve_end_idx <= solve_start_idx:
        return [], 0.0

    solve_motion = smoothed[solve_start_idx : solve_end_idx + 1]
    pause_threshold = float(np.percentile(solve_motion, 40))
    min_pause_frames = max(1, int(math.ceil(0.30 * fps)))
    quiet_mask = smoothed <= pause_threshold

    pauses: list[dict[str, float]] = []
    for start_idx, end_idx in _sustained_regions(
        quiet_mask,
        min_pause_frames,
        start_index=solve_start_idx,
        end_index=solve_end_idx,
    ):
        start_time = float(times[start_idx])
        end_time = float(times[min(end_idx, len(times) - 1)] + (1.0 / fps))
        duration = max(0.0, end_time - start_time)
        if duration >= 0.30:
            pauses.append(
                {
                    "start": start_time,
                    "end": end_time,
                    "duration": duration,
                }
            )

    return pauses, pause_threshold


def _estimate_turns(
    smoothed: np.ndarray,
    fps: float,
    solve_start_idx: int,
    solve_end_idx: int,
) -> int:
    if solve_end_idx <= solve_start_idx:
        return 0

    solve_motion = smoothed[solve_start_idx : solve_end_idx + 1]
    if solve_motion.size < 3:
        return 0

    min_peak_distance = max(1, int(round(0.08 * fps)))
    signal_std = float(np.std(solve_motion))
    prominence = max(0.20, signal_std * 0.35)

    try:
        from scipy.signal import find_peaks

        peaks, _ = find_peaks(
            solve_motion,
            distance=min_peak_distance,
            prominence=prominence,
        )
        if peaks.size == 0 and signal_std > 0:
            peaks, _ = find_peaks(
                solve_motion,
                distance=min_peak_distance,
                prominence=max(0.10, signal_std * 0.20),
            )
        return int(peaks.size)
    except Exception:
        return _count_local_maxima(solve_motion, min_peak_distance, prominence)


def _count_local_maxima(values: np.ndarray, min_distance: int, prominence: float) -> int:
    baseline = float(np.percentile(values, 50))
    peak_floor = baseline + max(0.05, prominence * 0.35)
    peaks: list[int] = []

    for idx in range(1, len(values) - 1):
        if values[idx] < peak_floor:
            continue
        if values[idx] <= values[idx - 1] or values[idx] < values[idx + 1]:
            continue
        if peaks and idx - peaks[-1] < min_distance:
            if values[idx] > values[peaks[-1]]:
                peaks[-1] = idx
            continue
        peaks.append(idx)

    return len(peaks)


def _first_sustained_region(
    mask: np.ndarray,
    min_frames: int,
    start_index: int = 0,
) -> int | None:
    for start, _end in _sustained_regions(mask, min_frames, start_index=start_index):
        return start
    return None


def _sustained_regions(
    mask: np.ndarray,
    min_frames: int,
    start_index: int = 0,
    end_index: int | None = None,
) -> list[tuple[int, int]]:
    if mask.size == 0:
        return []

    end_limit = len(mask) - 1 if end_index is None else min(end_index, len(mask) - 1)
    regions: list[tuple[int, int]] = []
    run_start: int | None = None

    for idx in range(max(0, start_index), end_limit + 1):
        if mask[idx]:
            if run_start is None:
                run_start = idx
        elif run_start is not None:
            run_end = idx - 1
            if run_end - run_start + 1 >= min_frames:
                regions.append((run_start, run_end))
            run_start = None

    if run_start is not None:
        run_end = end_limit
        if run_end - run_start + 1 >= min_frames:
            regions.append((run_start, run_end))

    return regions


def _build_feedback(
    solve_start: float,
    solve_end: float,
    solve_duration: float,
    pauses: list[dict[str, float]],
    estimated_turns: int,
    estimated_tps: float,
) -> str:
    if solve_duration <= 0:
        return (
            "CubeLens could not isolate a meaningful solve window. Try a clip with the cube "
            "clearly visible and minimal camera movement."
        )

    lines = [
        (
            f"Detected a solve window from {solve_start:.2f}s to {solve_end:.2f}s "
            f"({solve_duration:.2f}s total)."
        ),
        (
            f"Estimated {estimated_turns} motion peaks, giving a rough cadence of "
            f"{estimated_tps:.2f} turns per second."
        ),
    ]

    if pauses:
        longest = max(pauses, key=lambda pause: pause["duration"])
        lines.append(
            f"Found {len(pauses)} pause(s); the longest was {longest['duration']:.2f}s "
            f"around {longest['start']:.2f}s."
        )
        if longest["duration"] >= 0.75:
            lines.append(
                "The main improvement opportunity appears to be reducing long recognition gaps."
            )
        else:
            lines.append("The pauses are short, suggesting reasonably continuous motion.")
    else:
        lines.append("No clear pauses longer than 0.30s were detected inside the solve window.")

    if estimated_turns < 8:
        lines.append(
            "The turn estimate is very low, so the camera may be too static, too shaky, "
            "or the cube may be too small in frame."
        )
    elif estimated_tps < 2.0:
        lines.append("Motion cadence looks deliberate; smoother lookahead may raise TPS.")
    elif estimated_tps < 4.0:
        lines.append("Motion cadence is moderate, with room to gain from fewer pauses and tighter transitions.")
    else:
        lines.append("Motion cadence is high; verify the estimate because camera shake can inflate peak counts.")

    lines.append(
        "This is a motion-only MVP. It does not know exact Rubik's Cube moves, rotations, "
        "or solve legality."
    )
    return " ".join(lines)
