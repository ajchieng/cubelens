import { spawn } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, extname, join } from "node:path";
import { randomUUID } from "node:crypto";

import ffmpegPathValue from "ffmpeg-static";
import ffprobeStatic from "ffprobe-static";

import type { AnalysisResult, PauseInterval } from "@/lib/types";

const ANALYSIS_WIDTH = 360;
const ANALYSIS_HEIGHT = 240;
const ANALYSIS_FPS = 15;
const MAX_UPLOAD_BYTES = 350 * 1024 * 1024;

type VideoProbe = {
  fps: number;
  duration: number;
  width: number;
  height: number;
};

type RawMotion = {
  times: number[];
  motionScores: number[];
  sampledFrames: number;
};

export async function saveUploadedVideo(file: File): Promise<{
  filePath: string;
  cleanup: () => Promise<void>;
}> {
  if (!file || file.size <= 0) {
    throw new Error("Upload a non-empty video file.");
  }

  if (file.size > MAX_UPLOAD_BYTES) {
    throw new Error("Video is too large. Use a file under 350 MB for this MVP.");
  }

  const allowedTypes = new Set([
    "video/mp4",
    "video/quicktime",
    "video/x-msvideo",
    "video/avi",
    "application/octet-stream",
  ]);
  const extension = extname(file.name).toLowerCase();
  const allowedExtensions = new Set([".mp4", ".mov", ".avi", ".m4v"]);

  if (!allowedTypes.has(file.type) && !allowedExtensions.has(extension)) {
    throw new Error("Unsupported video type. Upload an MP4, MOV, or AVI file.");
  }

  const tempDir = await mkdtemp(join(tmpdir(), "cubelens-"));
  const safeName = basename(file.name).replace(/[^a-zA-Z0-9._-]/g, "_");
  const filePath = join(tempDir, `${randomUUID()}-${safeName || "upload.mp4"}`);
  const bytes = Buffer.from(await file.arrayBuffer());
  await writeFile(filePath, bytes);

  return {
    filePath,
    cleanup: () => rm(tempDir, { force: true, recursive: true }),
  };
}

export async function analyzeVideoFile(filePath: string): Promise<AnalysisResult> {
  const probe = await probeVideo(filePath);
  const raw = await extractMotionScores(filePath);

  if (raw.motionScores.length === 0) {
    throw new Error("Could not compute motion. The video needs at least two readable frames.");
  }

  const duration =
    Number.isFinite(probe.duration) && probe.duration > 0
      ? probe.duration
      : raw.sampledFrames / ANALYSIS_FPS;
  const smoothWindow = Math.max(1, Math.round(ANALYSIS_FPS * 0.15));
  const smoothedMotion = movingAverage(raw.motionScores, smoothWindow);

  const { index: startIndex, threshold: startThreshold } = detectSolveStart(
    smoothedMotion,
    ANALYSIS_FPS,
  );
  const { index: endIndex, threshold: endThreshold } = detectSolveEnd(
    smoothedMotion,
    ANALYSIS_FPS,
    startIndex,
  );

  const solveStart = raw.times[startIndex] ?? 0;
  let solveEnd = raw.times[Math.min(endIndex, raw.times.length - 1)] ?? duration;
  if (solveEnd <= solveStart) {
    solveEnd = raw.times.at(-1) ?? duration;
  }

  const solveDuration = Math.max(0, solveEnd - solveStart);
  const { pauses, threshold: pauseThreshold } = detectPauses(
    smoothedMotion,
    raw.times,
    ANALYSIS_FPS,
    startIndex,
    endIndex,
  );
  const estimatedTurns = estimateTurns(smoothedMotion, ANALYSIS_FPS, startIndex, endIndex);
  const estimatedTps = solveDuration > 0 ? estimatedTurns / solveDuration : 0;

  return {
    fps: probe.fps,
    analysisFps: ANALYSIS_FPS,
    duration,
    times: raw.times,
    motionScores: raw.motionScores,
    smoothedMotion,
    solveStart,
    solveEnd,
    solveDuration,
    pauses,
    estimatedTurns,
    estimatedTps,
    feedback: buildFeedback({
      solveStart,
      solveEnd,
      solveDuration,
      pauses,
      estimatedTurns,
      estimatedTps,
    }),
    thresholds: {
      start: startThreshold,
      end: endThreshold,
      pause: pauseThreshold,
    },
  };
}

async function probeVideo(filePath: string): Promise<VideoProbe> {
  const ffprobePath = ffprobeStatic.path;
  const output = await runProcess(ffprobePath, [
    "-v",
    "error",
    "-select_streams",
    "v:0",
    "-show_entries",
    "stream=avg_frame_rate,width,height:format=duration",
    "-of",
    "json",
    filePath,
  ]);
  const parsed = JSON.parse(output.stdout || "{}") as {
    streams?: Array<{
      avg_frame_rate?: string;
      width?: number;
      height?: number;
    }>;
    format?: {
      duration?: string;
    };
  };

  const stream = parsed.streams?.[0];
  return {
    fps: parseFrameRate(stream?.avg_frame_rate) || ANALYSIS_FPS,
    duration: Number.parseFloat(parsed.format?.duration ?? "0") || 0,
    width: stream?.width ?? 0,
    height: stream?.height ?? 0,
  };
}

async function extractMotionScores(filePath: string): Promise<RawMotion> {
  const ffmpegPath = ffmpegPathValue;
  if (!ffmpegPath) {
    throw new Error("ffmpeg binary was not found. Reinstall dependencies with npm install.");
  }

  const frameSize = ANALYSIS_WIDTH * ANALYSIS_HEIGHT;
  const args = [
    "-v",
    "error",
    "-i",
    filePath,
    "-an",
    "-vf",
    `fps=${ANALYSIS_FPS},scale=${ANALYSIS_WIDTH}:${ANALYSIS_HEIGHT}:flags=fast_bilinear,format=gray`,
    "-f",
    "rawvideo",
    "pipe:1",
  ];

  return new Promise((resolve, reject) => {
    const child = spawn(ffmpegPath, args);
    if (!child.stdout || !child.stderr) {
      reject(new Error("Could not open ffmpeg output streams."));
      return;
    }

    let pending = Buffer.alloc(0);
    let previousFrame: Buffer | null = null;
    let sampledFrames = 0;
    let stderr = "";
    const times: number[] = [];
    const motionScores: number[] = [];

    child.stdout.on("data", (chunk: Buffer) => {
      pending = Buffer.concat([pending, chunk]);

      while (pending.length >= frameSize) {
        const currentFrame = pending.subarray(0, frameSize);
        pending = pending.subarray(frameSize);

        if (previousFrame) {
          let totalDifference = 0;
          for (let index = 0; index < frameSize; index += 1) {
            totalDifference += Math.abs(currentFrame[index] - previousFrame[index]);
          }
          motionScores.push(totalDifference / frameSize);
          times.push(sampledFrames / ANALYSIS_FPS);
        }

        previousFrame = Buffer.from(currentFrame);
        sampledFrames += 1;
      }
    });

    child.stderr.on("data", (chunk: Buffer) => {
      stderr += chunk.toString("utf8");
      if (stderr.length > 4000) {
        stderr = stderr.slice(-4000);
      }
    });

    child.on("error", (error: Error) => reject(error));
    child.on("close", (code: number | null) => {
      if (code !== 0) {
        reject(new Error(stderr.trim() || `ffmpeg exited with code ${code}`));
        return;
      }

      resolve({ times, motionScores, sampledFrames });
    });
  });
}

function parseFrameRate(value?: string): number {
  if (!value || value === "0/0") {
    return 0;
  }

  const [numerator, denominator] = value.split("/").map(Number);
  if (!denominator) {
    return numerator || 0;
  }

  return numerator / denominator;
}

function movingAverage(values: number[], windowSize: number): number[] {
  if (values.length === 0) {
    return [];
  }

  const window = Math.max(1, Math.min(windowSize, values.length));
  if (window <= 1) {
    return values.slice();
  }

  const leftPad = Math.floor(window / 2);
  const rightPad = window - 1 - leftPad;
  const padded = [
    ...Array.from({ length: leftPad }, () => values[0]),
    ...values,
    ...Array.from({ length: rightPad }, () => values[values.length - 1]),
  ];

  const smoothed: number[] = [];
  let runningSum = 0;

  for (let index = 0; index < padded.length; index += 1) {
    runningSum += padded[index];
    if (index >= window) {
      runningSum -= padded[index - window];
    }
    if (index >= window - 1) {
      smoothed.push(runningSum / window);
    }
  }

  return smoothed;
}

function detectSolveStart(
  smoothedMotion: number[],
  fps: number,
): { index: number; threshold: number } {
  const meanValue = mean(smoothedMotion);
  const stdValue = standardDeviation(smoothedMotion);
  const threshold = meanValue + 1.5 * stdValue;
  const p25 = percentile(smoothedMotion, 25);
  const p60 = percentile(smoothedMotion, 60);
  const p75 = percentile(smoothedMotion, 75);
  const robustThreshold = Math.max(p60, median(smoothedMotion) + 0.35 * (p75 - p25));
  const minFrames = Math.max(1, Math.ceil(0.25 * fps));
  const fallbackThresholds = [
    robustThreshold,
    p60,
    threshold,
    median(smoothedMotion) + 0.5 * stdValue,
  ];

  for (const candidateThreshold of fallbackThresholds) {
    if (candidateThreshold <= 0) {
      continue;
    }

    const index = firstSustainedRegion(
      smoothedMotion.map((value) => value >= candidateThreshold),
      minFrames,
    );
    if (index !== null) {
      return { index, threshold: candidateThreshold };
    }
  }

  return {
    index: maxIndex(smoothedMotion),
    threshold,
  };
}

function detectSolveEnd(
  smoothedMotion: number[],
  fps: number,
  solveStartIndex: number,
): { index: number; threshold: number } {
  const meanValue = mean(smoothedMotion);
  const stdValue = standardDeviation(smoothedMotion);
  const startThreshold = meanValue + 1.5 * stdValue;
  let idleThreshold = Math.max(
    percentile(smoothedMotion, 35),
    median(smoothedMotion) + 0.2 * stdValue,
  );

  if (startThreshold > 0) {
    idleThreshold = Math.min(idleThreshold, startThreshold * 0.75);
  }

  const minQuietFrames = Math.max(1, Math.ceil(1.0 * fps));
  const minActiveFrames = Math.max(1, Math.ceil(0.2 * fps));
  const minSolveFrames = Math.max(1, Math.ceil(0.5 * fps));
  const searchStart = Math.min(smoothedMotion.length - 1, solveStartIndex + minSolveFrames);

  const afterStartMotion = smoothedMotion.slice(solveStartIndex);
  const afterStartStd = standardDeviation(afterStartMotion);
  const activeThreshold = Math.max(
    idleThreshold * 1.15,
    percentile(afterStartMotion, 55),
    median(afterStartMotion) + 0.25 * afterStartStd,
  );
  const quietRegions = sustainedRegions(
    smoothedMotion.map((value) => value <= idleThreshold),
    minQuietFrames,
    searchStart,
  );

  for (const [quietStart, quietEnd] of quietRegions) {
    const hasSolveMotionAfterQuiet =
      firstSustainedRegion(
        smoothedMotion.map((value) => value >= activeThreshold),
        minActiveFrames,
        quietEnd + 1,
      ) !== null;

    if (!hasSolveMotionAfterQuiet) {
      return {
        index: findFinishEventIndex(
          smoothedMotion,
          solveStartIndex,
          quietStart,
          fps,
          idleThreshold,
          activeThreshold,
        ),
        threshold: idleThreshold,
      };
    }
  }

  const activeMask = smoothedMotion.map((value) => value >= activeThreshold);
  for (let index = smoothedMotion.length - 1; index >= searchStart; index -= 1) {
    if (activeMask[index]) {
      return {
        index: Math.min(index + 1, smoothedMotion.length - 1),
        threshold: idleThreshold,
      };
    }
  }

  return { index: smoothedMotion.length - 1, threshold: idleThreshold };
}

function findFinishEventIndex(
  smoothedMotion: number[],
  solveStartIndex: number,
  quietStartIndex: number,
  fps: number,
  idleThreshold: number,
  activeThreshold: number,
): number {
  if (quietStartIndex <= solveStartIndex) {
    return quietStartIndex;
  }

  const lookbackFrames = Math.max(1, Math.ceil(1.75 * fps));
  const lookbackStart = Math.max(solveStartIndex, quietStartIndex - lookbackFrames);
  const preQuietMotion = smoothedMotion.slice(solveStartIndex, quietStartIndex);
  const localMotion = smoothedMotion.slice(lookbackStart, quietStartIndex);
  const finishStd = standardDeviation(preQuietMotion);
  const peakFloor = Math.max(
    activeThreshold,
    percentile(preQuietMotion, 72),
    mean(preQuietMotion) + 0.35 * finishStd,
  );

  for (let index = quietStartIndex - 1; index >= lookbackStart; index -= 1) {
    const previous = smoothedMotion[Math.max(0, index - 1)];
    const next = smoothedMotion[Math.min(smoothedMotion.length - 1, index + 1)];
    const isPeak = smoothedMotion[index] >= previous && smoothedMotion[index] >= next;

    if (isPeak && smoothedMotion[index] >= peakFloor) {
      return Math.min(index + 1, smoothedMotion.length - 1);
    }
  }

  const activityFloor = Math.max(
    idleThreshold * 1.2,
    percentile(localMotion, 55),
    median(preQuietMotion) + 0.1 * finishStd,
  );

  for (let index = quietStartIndex - 1; index >= lookbackStart; index -= 1) {
    if (smoothedMotion[index] >= activityFloor) {
      return Math.min(index + 1, smoothedMotion.length - 1);
    }
  }

  return quietStartIndex;
}

function detectPauses(
  smoothedMotion: number[],
  times: number[],
  fps: number,
  solveStartIndex: number,
  solveEndIndex: number,
): { pauses: PauseInterval[]; threshold: number } {
  if (solveEndIndex <= solveStartIndex) {
    return { pauses: [], threshold: 0 };
  }

  const solveMotion = smoothedMotion.slice(solveStartIndex, solveEndIndex + 1);
  const threshold = percentile(solveMotion, 40);
  const minPauseFrames = Math.max(1, Math.ceil(0.3 * fps));
  const regions = sustainedRegions(
    smoothedMotion.map((value) => value <= threshold),
    minPauseFrames,
    solveStartIndex,
    solveEndIndex,
  );
  const pauses = regions
    .map(([startIndex, endIndex]) => {
      const start = times[startIndex] ?? 0;
      const end = (times[Math.min(endIndex, times.length - 1)] ?? start) + 1 / fps;
      return {
        start,
        end,
        duration: Math.max(0, end - start),
      };
    })
    .filter((pause) => pause.duration >= 0.3);

  return { pauses, threshold };
}

function estimateTurns(
  smoothedMotion: number[],
  fps: number,
  solveStartIndex: number,
  solveEndIndex: number,
): number {
  if (solveEndIndex <= solveStartIndex) {
    return 0;
  }

  const solveMotion = smoothedMotion.slice(solveStartIndex, solveEndIndex + 1);
  if (solveMotion.length < 3) {
    return 0;
  }

  const minDistance = Math.max(1, Math.round(0.08 * fps));
  const signalStd = standardDeviation(solveMotion);
  const prominence = Math.max(0.2, signalStd * 0.35);
  let peaks = countLocalMaxima(solveMotion, minDistance, prominence);

  if (peaks === 0 && signalStd > 0) {
    peaks = countLocalMaxima(solveMotion, minDistance, Math.max(0.1, signalStd * 0.2));
  }

  return peaks;
}

function countLocalMaxima(values: number[], minDistance: number, prominence: number): number {
  const baseline = percentile(values, 50);
  const peakFloor = baseline + Math.max(0.05, prominence * 0.35);
  const peaks: number[] = [];

  for (let index = 1; index < values.length - 1; index += 1) {
    if (values[index] < peakFloor) {
      continue;
    }

    if (values[index] <= values[index - 1] || values[index] < values[index + 1]) {
      continue;
    }

    if (peaks.length > 0 && index - peaks[peaks.length - 1] < minDistance) {
      if (values[index] > values[peaks[peaks.length - 1]]) {
        peaks[peaks.length - 1] = index;
      }
      continue;
    }

    peaks.push(index);
  }

  return peaks.length;
}

function firstSustainedRegion(mask: boolean[], minFrames: number, startIndex = 0): number | null {
  const region = sustainedRegions(mask, minFrames, startIndex)[0];
  return region ? region[0] : null;
}

function sustainedRegions(
  mask: boolean[],
  minFrames: number,
  startIndex = 0,
  endIndex = mask.length - 1,
): Array<[number, number]> {
  const regions: Array<[number, number]> = [];
  let runStart: number | null = null;
  const start = Math.max(0, startIndex);
  const end = Math.min(endIndex, mask.length - 1);

  for (let index = start; index <= end; index += 1) {
    if (mask[index]) {
      runStart ??= index;
      continue;
    }

    if (runStart !== null) {
      const runEnd = index - 1;
      if (runEnd - runStart + 1 >= minFrames) {
        regions.push([runStart, runEnd]);
      }
      runStart = null;
    }
  }

  if (runStart !== null) {
    const runEnd = end;
    if (runEnd - runStart + 1 >= minFrames) {
      regions.push([runStart, runEnd]);
    }
  }

  return regions;
}

function buildFeedback(input: {
  solveStart: number;
  solveEnd: number;
  solveDuration: number;
  pauses: PauseInterval[];
  estimatedTurns: number;
  estimatedTps: number;
}): string {
  const { solveStart, solveEnd, solveDuration, pauses, estimatedTurns, estimatedTps } = input;

  if (solveDuration <= 0) {
    return (
      "CubeLens could not isolate a meaningful solve window. Try a clip with the cube clearly " +
      "visible and minimal camera movement."
    );
  }

  const lines = [
    `Detected a solve window from ${solveStart.toFixed(2)}s to ${solveEnd.toFixed(
      2,
    )}s (${solveDuration.toFixed(2)}s total).`,
    `Estimated ${estimatedTurns} motion peaks, giving a rough cadence of ${estimatedTps.toFixed(
      2,
    )} turns per second.`,
  ];

  if (pauses.length > 0) {
    const longest = pauses.reduce((best, pause) =>
      pause.duration > best.duration ? pause : best,
    );
    lines.push(
      `Found ${pauses.length} pause(s); the longest was ${longest.duration.toFixed(
        2,
      )}s around ${longest.start.toFixed(2)}s.`,
    );
    lines.push(
      longest.duration >= 0.75
        ? "The main improvement opportunity appears to be reducing long recognition gaps."
        : "The pauses are short, suggesting reasonably continuous motion.",
    );
  } else {
    lines.push("No clear pauses longer than 0.30s were detected inside the solve window.");
  }

  if (estimatedTurns < 8) {
    lines.push(
      "The turn estimate is very low, so the camera may be too static, too shaky, or the cube may be too small in frame.",
    );
  } else if (estimatedTps < 2) {
    lines.push("Motion cadence looks deliberate; smoother lookahead may raise TPS.");
  } else if (estimatedTps < 4) {
    lines.push("Motion cadence is moderate, with room to gain from fewer pauses and tighter transitions.");
  } else {
    lines.push("Motion cadence is high; verify the estimate because camera shake can inflate peak counts.");
  }

  lines.push(
    "This is a motion-only MVP. It does not know exact Rubik's Cube moves, rotations, or solve legality.",
  );

  return lines.join(" ");
}

function mean(values: number[]): number {
  if (values.length === 0) {
    return 0;
  }

  return values.reduce((sum, value) => sum + value, 0) / values.length;
}

function standardDeviation(values: number[]): number {
  if (values.length === 0) {
    return 0;
  }

  const avg = mean(values);
  const variance = mean(values.map((value) => (value - avg) ** 2));
  return Math.sqrt(variance);
}

function median(values: number[]): number {
  return percentile(values, 50);
}

function percentile(values: number[], percentileValue: number): number {
  if (values.length === 0) {
    return 0;
  }

  const sorted = [...values].sort((a, b) => a - b);
  const position = (percentileValue / 100) * (sorted.length - 1);
  const lower = Math.floor(position);
  const upper = Math.ceil(position);
  const weight = position - lower;

  if (lower === upper) {
    return sorted[lower];
  }

  return sorted[lower] * (1 - weight) + sorted[upper] * weight;
}

function maxIndex(values: number[]): number {
  let bestIndex = 0;
  let bestValue = Number.NEGATIVE_INFINITY;

  values.forEach((value, index) => {
    if (value > bestValue) {
      bestValue = value;
      bestIndex = index;
    }
  });

  return bestIndex;
}

function runProcess(command: string, args: string[]): Promise<{ stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args);
    if (!child.stdout || !child.stderr) {
      reject(new Error(`Could not open process output streams for ${command}.`));
      return;
    }

    let stdout = "";
    let stderr = "";

    child.stdout.on("data", (chunk: Buffer) => {
      stdout += chunk.toString("utf8");
    });
    child.stderr.on("data", (chunk: Buffer) => {
      stderr += chunk.toString("utf8");
    });
    child.on("error", (error: Error) => reject(error));
    child.on("close", (code: number | null) => {
      if (code !== 0) {
        reject(new Error(stderr.trim() || `${command} exited with code ${code}`));
        return;
      }
      resolve({ stdout, stderr });
    });
  });
}
