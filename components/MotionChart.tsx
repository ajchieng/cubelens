import type { AnalysisResult } from "@/lib/types";

type MotionChartProps = {
  result: AnalysisResult;
};

const WIDTH = 1100;
const HEIGHT = 390;
const PADDING = {
  top: 28,
  right: 28,
  bottom: 42,
  left: 54,
};

export function MotionChart({ result }: MotionChartProps) {
  const data = downsample(result.times, result.motionScores, result.smoothedMotion, 900);
  const maxTime = Math.max(result.duration, data.times.at(-1) ?? 1, 1);
  const maxMotion = Math.max(...data.raw, ...data.smooth, 1) * 1.1;
  const innerWidth = WIDTH - PADDING.left - PADDING.right;
  const innerHeight = HEIGHT - PADDING.top - PADDING.bottom;
  const xScale = (value: number) => PADDING.left + (value / maxTime) * innerWidth;
  const yScale = (value: number) =>
    PADDING.top + innerHeight - (value / maxMotion) * innerHeight;

  const rawPath = buildPath(data.times, data.raw, xScale, yScale);
  const smoothPath = buildPath(data.times, data.smooth, xScale, yScale);
  const yTicks = [0, 0.25, 0.5, 0.75, 1].map((ratio) => ({
    value: maxMotion * ratio,
    y: PADDING.top + innerHeight - ratio * innerHeight,
  }));
  const xTicks = Array.from({ length: 6 }, (_, index) => {
    const value = (maxTime / 5) * index;
    return { value, x: xScale(value) };
  });

  return (
    <section className="rounded-[2rem] border border-navy/10 bg-paper/80 p-4 shadow-panel backdrop-blur md:p-6">
      <div className="mb-5 flex flex-col gap-3 md:flex-row md:items-end md:justify-between">
        <div>
          <p className="text-xs font-black uppercase tracking-[0.22em] text-teal">
            Motion trace
          </p>
          <h2 className="display-serif mt-1 text-3xl font-black tracking-[-0.05em]">
            Frame difference over time
          </h2>
        </div>
        <div className="flex flex-wrap gap-3 text-xs font-bold uppercase tracking-[0.16em] text-slatefog">
          <span className="inline-flex items-center gap-2">
            <span className="h-1.5 w-8 rounded-full bg-slatefog/35" />
            Raw
          </span>
          <span className="inline-flex items-center gap-2">
            <span className="h-1.5 w-8 rounded-full bg-clay" />
            Smoothed
          </span>
          <span className="inline-flex items-center gap-2">
            <span className="h-3 w-5 rounded bg-teal/25" />
            Pause
          </span>
        </div>
      </div>

      <div className="overflow-hidden rounded-3xl border border-navy/10 bg-[#fff7e9]">
        <svg
          role="img"
          aria-label="Motion signal graph"
          viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
          className="h-auto w-full"
        >
          <rect width={WIDTH} height={HEIGHT} fill="#fff7e9" />

          {yTicks.map((tick) => (
            <g key={`y-${tick.y}`}>
              <line
                x1={PADDING.left}
                x2={WIDTH - PADDING.right}
                y1={tick.y}
                y2={tick.y}
                stroke="rgba(13, 59, 102, 0.10)"
                strokeWidth="1"
              />
              <text
                x={PADDING.left - 12}
                y={tick.y + 4}
                textAnchor="end"
                className="fill-slatefog text-[12px] font-bold"
              >
                {tick.value.toFixed(0)}
              </text>
            </g>
          ))}

          {xTicks.map((tick) => (
            <g key={`x-${tick.x}`}>
              <line
                x1={tick.x}
                x2={tick.x}
                y1={PADDING.top}
                y2={PADDING.top + innerHeight}
                stroke="rgba(13, 59, 102, 0.07)"
                strokeWidth="1"
              />
              <text
                x={tick.x}
                y={HEIGHT - 16}
                textAnchor="middle"
                className="fill-slatefog text-[12px] font-bold"
              >
                {tick.value.toFixed(1)}s
              </text>
            </g>
          ))}

          {result.pauses.map((pause) => {
            const x = xScale(pause.start);
            const width = Math.max(2, xScale(pause.end) - x);
            return (
              <rect
                key={`${pause.start}-${pause.end}`}
                x={x}
                y={PADDING.top}
                width={width}
                height={innerHeight}
                fill="rgba(20, 125, 118, 0.18)"
              />
            );
          })}

          <path d={rawPath} fill="none" stroke="rgba(91, 107, 118, 0.34)" strokeWidth="2" />
          <path d={smoothPath} fill="none" stroke="#f26a3d" strokeWidth="5" />

          <MarkerLine
            x={xScale(result.solveStart)}
            y1={PADDING.top}
            y2={PADDING.top + innerHeight}
            label="Start"
            dash="8 8"
          />
          <MarkerLine
            x={xScale(result.solveEnd)}
            y1={PADDING.top}
            y2={PADDING.top + innerHeight}
            label="End"
            dash="3 8"
          />
        </svg>
      </div>
    </section>
  );
}

function MarkerLine({
  x,
  y1,
  y2,
  label,
  dash,
}: {
  x: number;
  y1: number;
  y2: number;
  label: string;
  dash: string;
}) {
  return (
    <g>
      <line x1={x} x2={x} y1={y1} y2={y2} stroke="#0d3b66" strokeWidth="3" strokeDasharray={dash} />
      <rect x={x - 30} y={y1 + 8} width="60" height="24" rx="12" fill="#0d3b66" />
      <text x={x} y={y1 + 25} textAnchor="middle" className="fill-paper text-[12px] font-black">
        {label}
      </text>
    </g>
  );
}

function buildPath(
  times: number[],
  values: number[],
  xScale: (value: number) => number,
  yScale: (value: number) => number,
): string {
  if (times.length === 0 || values.length === 0) {
    return "";
  }

  return times
    .map((time, index) => {
      const command = index === 0 ? "M" : "L";
      return `${command}${xScale(time).toFixed(2)},${yScale(values[index] ?? 0).toFixed(2)}`;
    })
    .join(" ");
}

function downsample(
  times: number[],
  raw: number[],
  smooth: number[],
  maxPoints: number,
): { times: number[]; raw: number[]; smooth: number[] } {
  if (times.length <= maxPoints) {
    return { times, raw, smooth };
  }

  const step = Math.max(1, Math.ceil(times.length / maxPoints));
  return {
    times: times.filter((_, index) => index % step === 0),
    raw: raw.filter((_, index) => index % step === 0),
    smooth: smooth.filter((_, index) => index % step === 0),
  };
}
