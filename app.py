from __future__ import annotations

import os
import tempfile
from pathlib import Path

import pandas as pd
import plotly.graph_objects as go
import streamlit as st

from analyzer import analyze_video


SUPPORTED_VIDEO_TYPES = ("mp4", "mov", "avi")


st.set_page_config(
    page_title="CubeLens",
    layout="wide",
    initial_sidebar_state="expanded",
)


def main() -> None:
    _inject_styles()

    st.markdown(
        """
        <section class="hero">
            <p class="eyebrow">Motion-only computer vision for speedcubing</p>
            <h1>CubeLens: Speedcubing Video Analyzer</h1>
            <p class="lede">
                Upload a solve video and CubeLens estimates the solve window, pauses,
                rough motion peaks, and turns-per-second from frame differences.
            </p>
        </section>
        """,
        unsafe_allow_html=True,
    )

    with st.sidebar:
        st.markdown("### How It Works")
        st.write(
            "CubeLens reads every frame with OpenCV, converts frames to grayscale, "
            "resizes them for speed, and tracks motion from absolute pixel differences."
        )
        st.info(
            "This MVP does not recognize R, U, F, rotations, cube state, or solve legality. "
            "Treat the report as a rough motion analysis."
        )
        st.markdown("### Upload Tips")
        st.write("Use a stable camera, keep the cube and hands visible, and include a small quiet period after the solve.")

    uploaded_file = st.file_uploader(
        "Upload a Rubik's Cube solve video",
        type=SUPPORTED_VIDEO_TYPES,
        help="Supported formats: MP4, MOV, AVI.",
    )

    if uploaded_file is None:
        _render_empty_state()
        return

    left, right = st.columns([0.42, 0.58], gap="large")
    with left:
        st.markdown("### Video Preview")
        st.video(uploaded_file)
        st.caption(
            f"`{uploaded_file.name}` | {_format_bytes(uploaded_file.size or 0)}"
        )

    with right:
        st.markdown("### Analysis")
        st.write(
            "Run the analyzer after upload. Processing time depends on video length, resolution, and codec."
        )
        run_analysis = st.button("Analyze Video", type="primary", use_container_width=True)

    if not run_analysis:
        return

    temp_path: str | None = None
    try:
        suffix = Path(uploaded_file.name).suffix or ".mp4"
        with tempfile.NamedTemporaryFile(delete=False, suffix=suffix) as temp_file:
            temp_file.write(uploaded_file.getbuffer())
            temp_path = temp_file.name

        with st.spinner("Processing frames and estimating solve timing..."):
            result = analyze_video(temp_path)

        _render_report(result)
    except Exception as exc:
        st.error(f"CubeLens could not analyze this video: {exc}")
    finally:
        if temp_path and os.path.exists(temp_path):
            os.unlink(temp_path)


def _render_empty_state() -> None:
    st.markdown(
        """
        <div class="empty-state">
            <h3>Upload a solve video to begin.</h3>
            <p>
                CubeLens works best on clips where the camera is fixed and the cube fills
                a meaningful part of the frame. It only needs motion, not cube stickers or notation.
            </p>
        </div>
        """,
        unsafe_allow_html=True,
    )


def _render_report(result: dict) -> None:
    st.markdown("## Performance Report")

    pauses = result["pauses"]
    longest_pause = max((pause["duration"] for pause in pauses), default=0.0)

    metric_cols = st.columns(6)
    metric_cols[0].metric("Solve Duration", f"{result['solve_duration']:.2f}s")
    metric_cols[1].metric("Start Time", f"{result['solve_start']:.2f}s")
    metric_cols[2].metric("End Time", f"{result['solve_end']:.2f}s")
    metric_cols[3].metric("Pauses", str(len(pauses)))
    metric_cols[4].metric("Est. Turns", str(result["estimated_turns"]))
    metric_cols[5].metric("Est. TPS", f"{result['estimated_tps']:.2f}")

    sub_cols = st.columns(3)
    sub_cols[0].metric("Longest Pause", f"{longest_pause:.2f}s")
    sub_cols[1].metric("Video FPS", f"{result['fps']:.1f}")
    sub_cols[2].metric("Video Duration", f"{result['duration']:.2f}s")

    st.plotly_chart(_build_motion_chart(result), use_container_width=True)

    table_col, feedback_col = st.columns([0.45, 0.55], gap="large")
    with table_col:
        st.markdown("### Pause Intervals")
        if pauses:
            pause_df = pd.DataFrame(pauses)
            st.dataframe(
                pause_df.style.format(
                    {
                        "start": "{:.2f}s",
                        "end": "{:.2f}s",
                        "duration": "{:.2f}s",
                    }
                ),
                hide_index=True,
                use_container_width=True,
            )
        else:
            st.success("No pauses of at least 0.30s were detected.")

    with feedback_col:
        st.markdown("### Feedback")
        st.markdown(
            f"""
            <div class="feedback-card">
                {result["feedback"]}
            </div>
            """,
            unsafe_allow_html=True,
        )

    with st.expander("Technical Details"):
        st.write(
            "Start is detected from sustained high motion. End is detected from sustained low motion "
            "after the solve has started. Pauses are low-motion intervals inside the solve window."
        )
        details = {
            "start_threshold": result.get("start_threshold"),
            "end_threshold": result.get("end_threshold"),
            "pause_threshold": result.get("pause_threshold"),
            "motion_samples": len(result["motion_scores"]),
        }
        st.json(details)


def _build_motion_chart(result: dict) -> go.Figure:
    times = result["times"]
    raw_motion = result["motion_scores"]
    smoothed_motion = result["smoothed_motion"]
    plot_times, plot_raw, plot_smooth = _downsample(times, raw_motion, smoothed_motion)

    fig = go.Figure()
    fig.add_trace(
        go.Scatter(
            x=plot_times,
            y=plot_raw,
            mode="lines",
            name="Raw motion",
            line=dict(color="rgba(91, 107, 118, 0.32)", width=1),
            hovertemplate="Time %{x:.2f}s<br>Raw %{y:.2f}<extra></extra>",
        )
    )
    fig.add_trace(
        go.Scatter(
            x=plot_times,
            y=plot_smooth,
            mode="lines",
            name="Smoothed motion",
            line=dict(color="#f26a3d", width=3),
            hovertemplate="Time %{x:.2f}s<br>Smoothed %{y:.2f}<extra></extra>",
        )
    )

    for pause in result["pauses"]:
        fig.add_vrect(
            x0=pause["start"],
            x1=pause["end"],
            fillcolor="rgba(20, 125, 118, 0.18)",
            line_width=0,
            layer="below",
            annotation_text="Pause",
            annotation_position="top left",
        )

    fig.add_vline(
        x=result["solve_start"],
        line=dict(color="#0d3b66", width=2, dash="dash"),
        annotation_text="Start",
        annotation_position="top",
    )
    fig.add_vline(
        x=result["solve_end"],
        line=dict(color="#0d3b66", width=2, dash="dot"),
        annotation_text="End",
        annotation_position="top",
    )

    fig.update_layout(
        title="Motion Signal Over Time",
        xaxis_title="Time (seconds)",
        yaxis_title="Mean frame difference",
        hovermode="x unified",
        legend=dict(orientation="h", yanchor="bottom", y=1.02, xanchor="right", x=1),
        margin=dict(l=20, r=20, t=70, b=35),
        paper_bgcolor="rgba(0,0,0,0)",
        plot_bgcolor="#fffaf1",
        font=dict(family="Avenir Next, Trebuchet MS, sans-serif", color="#15212b"),
    )
    fig.update_xaxes(showgrid=True, gridcolor="rgba(13, 59, 102, 0.10)")
    fig.update_yaxes(showgrid=True, gridcolor="rgba(13, 59, 102, 0.10)")
    return fig


def _downsample(
    times: list[float],
    raw_motion: list[float],
    smoothed_motion: list[float],
    max_points: int = 4500,
) -> tuple[list[float], list[float], list[float]]:
    if len(times) <= max_points:
        return times, raw_motion, smoothed_motion

    step = max(1, len(times) // max_points)
    return times[::step], raw_motion[::step], smoothed_motion[::step]


def _format_bytes(size: int) -> str:
    if size <= 0:
        return "unknown size"
    units = ("B", "KB", "MB", "GB")
    value = float(size)
    unit_index = 0
    while value >= 1024 and unit_index < len(units) - 1:
        value /= 1024
        unit_index += 1
    return f"{value:.1f} {units[unit_index]}"


def _inject_styles() -> None:
    st.markdown(
        """
        <style>
        :root {
            --ink: #15212b;
            --muted: #5b6b76;
            --paper: #fffaf1;
            --clay: #f26a3d;
            --teal: #147d76;
            --navy: #0d3b66;
        }

        .stApp {
            background:
                radial-gradient(circle at 12% 12%, rgba(242, 106, 61, 0.16), transparent 26rem),
                radial-gradient(circle at 88% 8%, rgba(20, 125, 118, 0.14), transparent 24rem),
                linear-gradient(135deg, #fffaf1 0%, #f2ede2 52%, #e7f0ec 100%);
            color: var(--ink);
        }

        .block-container {
            padding-top: 2.2rem;
            padding-bottom: 3rem;
        }

        .hero {
            border: 1px solid rgba(13, 59, 102, 0.14);
            border-radius: 28px;
            padding: 2.1rem 2.3rem;
            margin-bottom: 1.4rem;
            background:
                linear-gradient(120deg, rgba(255, 250, 241, 0.94), rgba(255, 250, 241, 0.72)),
                repeating-linear-gradient(135deg, rgba(13, 59, 102, 0.08) 0 1px, transparent 1px 16px);
            box-shadow: 0 22px 70px rgba(13, 59, 102, 0.10);
        }

        .eyebrow {
            color: var(--teal);
            font-family: Avenir Next, Trebuchet MS, sans-serif;
            font-size: 0.82rem;
            font-weight: 800;
            letter-spacing: 0.16em;
            margin: 0 0 0.4rem 0;
            text-transform: uppercase;
        }

        .hero h1 {
            color: var(--ink);
            font-family: Georgia, Cambria, serif;
            font-size: clamp(2.3rem, 6vw, 5.2rem);
            letter-spacing: -0.06em;
            line-height: 0.93;
            margin: 0;
        }

        .lede {
            color: var(--muted);
            font-family: Avenir Next, Trebuchet MS, sans-serif;
            font-size: 1.08rem;
            max-width: 780px;
            margin: 1rem 0 0;
        }

        .empty-state,
        .feedback-card {
            border: 1px solid rgba(13, 59, 102, 0.13);
            border-radius: 22px;
            background: rgba(255, 250, 241, 0.76);
            padding: 1.35rem 1.45rem;
            box-shadow: 0 14px 40px rgba(13, 59, 102, 0.08);
        }

        .empty-state h3 {
            margin-top: 0;
            color: var(--navy);
        }

        .feedback-card {
            color: var(--ink);
            font-size: 1.02rem;
            line-height: 1.65;
        }

        div[data-testid="stMetric"] {
            border: 1px solid rgba(13, 59, 102, 0.12);
            border-radius: 18px;
            padding: 1rem;
            background: rgba(255, 250, 241, 0.78);
            box-shadow: 0 10px 30px rgba(13, 59, 102, 0.07);
        }

        div[data-testid="stMetricValue"] {
            color: var(--clay);
            font-family: Georgia, Cambria, serif;
        }

        .stButton > button {
            border-radius: 999px;
            border: 0;
            background: linear-gradient(135deg, var(--navy), var(--teal));
            color: white;
            font-weight: 800;
        }

        .stButton > button:hover {
            border: 0;
            filter: brightness(1.04);
        }
        </style>
        """,
        unsafe_allow_html=True,
    )


if __name__ == "__main__":
    main()
