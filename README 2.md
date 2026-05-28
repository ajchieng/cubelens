# CubeLens

CubeLens is a rough computer vision analyzer for speedcubing solve videos. Upload a Rubik's Cube solve and it estimates the solve start, solve end, pauses, rough motion peaks, and turns-per-second from frame-to-frame motion.

This is an MVP. It does **not** recognize exact moves such as `R`, `U`, or `R'`, and it does not verify cube state or solve legality. Camera shake, hand repositioning, cube rotations, and cuts in the video can affect the estimates.

## Features

- Upload `mp4`, `mov`, or `avi` videos in Streamlit.
- Process video frame by frame with OpenCV `VideoCapture`.
- Convert frames to grayscale and resize for faster analysis.
- Compute motion from absolute pixel differences between consecutive frames.
- Smooth the motion signal with an FPS-aware moving average.
- Estimate solve start and end from sustained motion changes.
- Detect pauses of at least `0.30s` inside the solve window.
- Estimate rough turn count by counting peaks in the smoothed motion signal.
- Display metrics, a motion graph, shaded pause intervals, and a short feedback report.

## Install

```bash
pip install -r requirements.txt
```

## Run

```bash
streamlit run app.py
```

## Notes

CubeLens works best when the camera is stable, the cube and hands are clearly visible, and the clip includes a short quiet period after the solve. The output should be treated as a motion-based coaching aid, not as an official timer or move counter.
