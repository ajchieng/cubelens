# CubeLens

CubeLens is a rough motion-based speedcubing video analyzer built with Next.js, React, TypeScript, Tailwind CSS, and Node.js.

Upload a Rubik's Cube solve video and CubeLens estimates:

- Solve start and end time
- Solve duration
- Pauses inside the solve
- Longest pause
- Rough motion peaks as estimated turns
- Rough turns-per-second
- A motion graph with highlighted pause intervals
- A short feedback report

This is an MVP. It does **not** recognize exact Rubik's Cube moves such as `R`, `U`, or `R'`, and it does not verify cube state or solve legality. It analyzes motion patterns only.

## How It Works

The React UI uploads the video to a local Next.js API route. The Node.js route saves the video temporarily, samples grayscale frames with `ffmpeg`, computes absolute frame differences, smooths the motion signal, detects the solve window, finds low-motion pauses, counts rough motion peaks, and deletes the temporary file.

## Install

```bash
npm install
```

## Run

```bash
npm run dev
```

Then open:

```text
http://localhost:3000
```

## Useful Commands

```bash
npm run typecheck
npm run build
```

## Notes

CubeLens works best when the camera is stable, the cube and hands are clearly visible, and the clip includes a short quiet period after the solve. Camera shake, hand repositioning, cube rotations, and jump cuts can affect the estimates.

The previous Streamlit/Python MVP files are still present for reference, but the main app is now the Next.js website.
