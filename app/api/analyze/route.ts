import { NextResponse } from "next/server";

import { analyzeVideoFile, saveUploadedVideo } from "@/lib/serverAnalyzer";
import type { AnalyzeResponse } from "@/lib/types";

export const runtime = "nodejs";
export const maxDuration = 120;

export async function POST(request: Request): Promise<NextResponse<AnalyzeResponse>> {
  let cleanup: (() => Promise<void>) | null = null;

  try {
    const formData = await request.formData();
    const video = formData.get("video");

    if (!(video instanceof File)) {
      return NextResponse.json(
        { ok: false, error: "Missing video file. Upload a video under the field name 'video'." },
        { status: 400 },
      );
    }

    const saved = await saveUploadedVideo(video);
    cleanup = saved.cleanup;

    const result = await analyzeVideoFile(saved.filePath);
    return NextResponse.json({ ok: true, result });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Unknown analysis error.";
    return NextResponse.json({ ok: false, error: message }, { status: 500 });
  } finally {
    if (cleanup) {
      await cleanup().catch(() => undefined);
    }
  }
}
