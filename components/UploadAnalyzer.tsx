"use client";

import { ChangeEvent, FormEvent, useEffect, useState } from "react";

import { MetricCard } from "@/components/MetricCard";
import { MotionChart } from "@/components/MotionChart";
import { formatBytes, formatNumber, formatSeconds } from "@/lib/format";
import type { AnalysisResult, AnalyzeResponse } from "@/lib/types";

const ACCEPTED_VIDEO_TYPES = ".mp4,.mov,.avi,.m4v,video/mp4,video/quicktime,video/x-msvideo";
const BROWSER_PREVIEW_TYPES = new Set(["video/mp4", "video/quicktime", "video/x-m4v"]);

export function UploadAnalyzer() {
  const [file, setFile] = useState<File | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [previewMessage, setPreviewMessage] = useState<string | null>(null);
  const [result, setResult] = useState<AnalysisResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [isAnalyzing, setIsAnalyzing] = useState(false);

  useEffect(() => {
    if (!file) {
      setPreviewUrl(null);
      return;
    }

    if (!canAttemptBrowserPreview(file)) {
      setPreviewUrl(null);
      setPreviewMessage(
        "Preview is disabled for this file type or codec. You can still analyze it server-side.",
      );
      return;
    }

    const objectUrl = URL.createObjectURL(file);
    setPreviewUrl(objectUrl);
    setPreviewMessage(null);

    return () => {
      URL.revokeObjectURL(objectUrl);
    };
  }, [file]);

  function handleFileChange(event: ChangeEvent<HTMLInputElement>) {
    const nextFile = event.target.files?.[0] ?? null;
    setFile(nextFile);
    setResult(null);
    setError(null);
    setPreviewMessage(null);
  }

  async function handleAnalyze(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();

    if (!file) {
      setError("Choose a video file first.");
      return;
    }

    setIsAnalyzing(true);
    setError(null);
    setResult(null);

    try {
      const body = new FormData();
      body.append("video", file);

      const response = await fetch("/api/analyze", {
        method: "POST",
        body,
      });
      const payload = (await response.json()) as AnalyzeResponse;

      if (!payload.ok) {
        throw new Error(payload.error);
      }

      setResult(payload.result);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Analysis failed.");
    } finally {
      setIsAnalyzing(false);
    }
  }

  return (
    <div className="grid gap-8 lg:grid-cols-[0.9fr_1.1fr]">
      <section className="rounded-[2rem] border border-navy/10 bg-paper/80 p-5 shadow-panel backdrop-blur md:p-7">
        <div className="mb-6">
          <p className="text-xs font-black uppercase tracking-[0.22em] text-teal">Upload</p>
          <h2 className="display-serif mt-2 text-4xl font-black tracking-[-0.06em]">
            Feed CubeLens a solve
          </h2>
          <p className="mt-3 leading-7 text-slatefog">
            Files are posted to the local Next.js API route, saved temporarily, analyzed with
            ffmpeg frame sampling, then deleted.
          </p>
        </div>

        <form onSubmit={handleAnalyze} className="space-y-5">
          <label className="group flex cursor-pointer flex-col items-center justify-center rounded-3xl border-2 border-dashed border-navy/20 bg-white/45 px-5 py-10 text-center transition hover:-translate-y-0.5 hover:border-clay/60 hover:bg-white/65">
            <span className="display-serif text-2xl font-black tracking-[-0.04em] text-ink">
              Choose video
            </span>
            <span className="mt-2 text-sm leading-6 text-slatefog">
              MP4, MOV, AVI, or M4V. Keep it under 350 MB for this MVP.
            </span>
            <input
              className="sr-only"
              type="file"
              accept={ACCEPTED_VIDEO_TYPES}
              onChange={handleFileChange}
            />
          </label>

          {file ? (
            <div className="rounded-3xl border border-navy/10 bg-white/50 p-4">
              <p className="font-black text-ink">{file.name}</p>
              <p className="mt-1 text-sm text-slatefog">{formatBytes(file.size)}</p>
            </div>
          ) : null}

          <button
            type="submit"
            disabled={!file || isAnalyzing}
            className="w-full rounded-full bg-gradient-to-r from-navy to-teal px-6 py-4 font-black uppercase tracking-[0.18em] text-paper shadow-card transition hover:-translate-y-0.5 hover:brightness-105 disabled:cursor-not-allowed disabled:opacity-50 disabled:hover:translate-y-0"
          >
            {isAnalyzing ? "Analyzing video..." : "Analyze video"}
          </button>
        </form>

        {error ? (
          <div className="mt-5 rounded-3xl border border-clay/25 bg-clay/10 p-4 text-sm font-bold leading-6 text-ink">
            {error}
          </div>
        ) : null}

        {previewUrl ? (
          <div className="mt-7 overflow-hidden rounded-3xl border border-navy/10 bg-ink">
            <video
              src={previewUrl}
              controls
              preload="metadata"
              className="aspect-video w-full bg-ink object-contain"
              onError={(event) => {
                event.preventDefault();
                event.stopPropagation();
                setPreviewMessage(
                  "Your browser cannot preview this video codec. The server analyzer can still process the upload.",
                );
                setPreviewUrl(null);
              }}
            />
          </div>
        ) : previewMessage ? (
          <div className="mt-7 rounded-3xl border border-navy/10 bg-white/35 p-5 text-sm font-bold leading-7 text-slatefog">
            {previewMessage}
          </div>
        ) : (
          <div className="mt-7 rounded-3xl border border-navy/10 bg-white/35 p-5 text-sm leading-7 text-slatefog">
            Tip: use a stable camera, keep the cube large in frame, and include a short quiet
            period after the solve so the end detector has something to lock onto.
          </div>
        )}
      </section>

      <section className="min-w-0 space-y-6">
        {isAnalyzing ? <AnalyzingState /> : null}
        {!isAnalyzing && !result ? <EmptyReport /> : null}
        {result ? <Report result={result} /> : null}
      </section>
    </div>
  );
}

function canAttemptBrowserPreview(file: File): boolean {
  if (!BROWSER_PREVIEW_TYPES.has(file.type)) {
    return false;
  }

  const video = document.createElement("video");
  return video.canPlayType(file.type) !== "";
}

function EmptyReport() {
  return (
    <div className="flex min-h-[32rem] items-center rounded-[2rem] border border-navy/10 bg-paper/70 p-8 shadow-panel backdrop-blur">
      <div>
        <p className="text-xs font-black uppercase tracking-[0.22em] text-teal">Report</p>
        <h2 className="display-serif mt-2 text-4xl font-black tracking-[-0.06em]">
          Your analysis appears here
        </h2>
        <p className="mt-4 max-w-xl leading-8 text-slatefog">
          CubeLens will show solve timing, pause intervals, rough turn count, TPS, and a motion
          signal graph with pause shading.
        </p>
      </div>
    </div>
  );
}

function AnalyzingState() {
  return (
    <div className="overflow-hidden rounded-[2rem] border border-navy/10 bg-paper/80 p-8 shadow-panel backdrop-blur">
      <div className="relative h-3 overflow-hidden rounded-full bg-navy/10">
        <div className="absolute inset-y-0 w-1/2 animate-sweep rounded-full bg-gradient-to-r from-clay via-brass to-teal" />
      </div>
      <h2 className="display-serif mt-7 text-4xl font-black tracking-[-0.06em]">
        Sampling frames
      </h2>
      <p className="mt-4 leading-8 text-slatefog">
        The server is extracting grayscale frames, computing frame differences, smoothing the
        signal, and estimating pauses and motion peaks.
      </p>
    </div>
  );
}

function Report({ result }: { result: AnalysisResult }) {
  const longestPause = result.pauses.reduce(
    (best, pause) => Math.max(best, pause.duration),
    0,
  );

  return (
    <div className="space-y-6">
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
        <MetricCard label="Solve duration" value={formatSeconds(result.solveDuration)} />
        <MetricCard label="Start time" value={formatSeconds(result.solveStart)} />
        <MetricCard label="End time" value={formatSeconds(result.solveEnd)} />
        <MetricCard label="Pauses" value={String(result.pauses.length)} />
        <MetricCard label="Longest pause" value={formatSeconds(longestPause)} />
        <MetricCard label="Estimated TPS" value={formatNumber(result.estimatedTps)} />
        <MetricCard label="Estimated turns" value={String(result.estimatedTurns)} />
        <MetricCard label="Video FPS" value={formatNumber(result.fps, 1)} />
        <MetricCard label="Sample rate" value={`${formatNumber(result.analysisFps, 0)} fps`} />
      </div>

      <MotionChart result={result} />

      <div className="grid gap-6 xl:grid-cols-[0.95fr_1.05fr]">
        <section className="rounded-[2rem] border border-navy/10 bg-paper/80 p-6 shadow-card backdrop-blur">
          <p className="text-xs font-black uppercase tracking-[0.22em] text-teal">
            Pause intervals
          </p>
          {result.pauses.length > 0 ? (
            <div className="mt-4 overflow-hidden rounded-2xl border border-navy/10">
              <table className="w-full border-collapse text-left text-sm">
                <thead className="bg-navy text-paper">
                  <tr>
                    <th className="px-4 py-3">Start</th>
                    <th className="px-4 py-3">End</th>
                    <th className="px-4 py-3">Duration</th>
                  </tr>
                </thead>
                <tbody>
                  {result.pauses.map((pause) => (
                    <tr key={`${pause.start}-${pause.end}`} className="border-t border-navy/10">
                      <td className="px-4 py-3">{formatSeconds(pause.start)}</td>
                      <td className="px-4 py-3">{formatSeconds(pause.end)}</td>
                      <td className="px-4 py-3 font-black text-clay">
                        {formatSeconds(pause.duration)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <p className="mt-4 rounded-2xl bg-teal/10 p-4 text-sm font-bold leading-7 text-ink">
              No pauses of at least 0.30s were detected inside the solve window.
            </p>
          )}
        </section>

        <section className="rounded-[2rem] border border-navy/10 bg-paper/80 p-6 shadow-card backdrop-blur">
          <p className="text-xs font-black uppercase tracking-[0.22em] text-teal">Feedback</p>
          <p className="mt-4 text-base leading-8 text-ink">{result.feedback}</p>
          <div className="mt-5 rounded-2xl bg-white/50 p-4 text-xs leading-6 text-slatefog">
            Thresholds: start {formatNumber(result.thresholds.start)}, end{" "}
            {formatNumber(result.thresholds.end)}, pause {formatNumber(result.thresholds.pause)}.
          </div>
        </section>
      </div>
    </div>
  );
}
