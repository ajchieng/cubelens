export type PauseInterval = {
  start: number;
  end: number;
  duration: number;
};

export type AnalysisResult = {
  fps: number;
  analysisFps: number;
  duration: number;
  times: number[];
  motionScores: number[];
  smoothedMotion: number[];
  solveStart: number;
  solveEnd: number;
  solveDuration: number;
  pauses: PauseInterval[];
  estimatedTurns: number;
  estimatedTps: number;
  feedback: string;
  thresholds: {
    start: number;
    end: number;
    pause: number;
  };
};

export type AnalyzeResponse =
  | {
      ok: true;
      result: AnalysisResult;
    }
  | {
      ok: false;
      error: string;
    };
