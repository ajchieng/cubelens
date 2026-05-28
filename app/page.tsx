import { UploadAnalyzer } from "@/components/UploadAnalyzer";

export default function Home() {
  return (
    <main className="mx-auto flex min-h-screen w-full max-w-7xl flex-col gap-6 px-4 py-5 sm:px-6 lg:px-8">
      <section className="border-b border-ink/10 bg-paper/75 pb-6 pt-2 backdrop-blur-sm">
        <div className="grid gap-6 lg:grid-cols-[1.2fr_0.8fr] lg:items-end">
          <div>
            <p className="mb-3 text-xs font-semibold uppercase tracking-[0.18em] text-clay">
              Motion-based solve analysis
            </p>
            <h1 className="max-w-4xl text-5xl font-black leading-none tracking-[-0.06em] text-ink sm:text-6xl lg:text-7xl">
              CubeLens
            </h1>
            <p className="mt-4 max-w-2xl text-base leading-7 text-slatefog sm:text-lg">
              Upload a solve video to estimate the solve window, pause intervals, motion peaks,
              and rough turns-per-second from frame motion.
            </p>
          </div>

          <div className="border-l-2 border-clay bg-white/70 p-4 shadow-card">
            <p className="text-xs font-bold uppercase tracking-[0.16em] text-ink">MVP scope</p>
            <p className="mt-2 text-sm leading-6 text-slatefog">
              Motion-only today. No exact move recognition, cube-state validation, or official
              timer replacement.
            </p>
          </div>
        </div>
      </section>

      <UploadAnalyzer />
    </main>
  );
}
