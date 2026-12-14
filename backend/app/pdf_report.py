"""PDF examination and proctoring report generator using ReportLab."""

from datetime import datetime, timezone
from pathlib import Path
from typing import List

from reportlab.lib import colors
from reportlab.lib.pagesizes import letter
from reportlab.lib.styles import ParagraphStyle, getSampleStyleSheet
from reportlab.lib.units import inch
from reportlab.platypus import (
    Paragraph,
    SimpleDocTemplate,
    Spacer,
    Table,
    TableStyle,
)

from .config import REPORTS_DIR
from .models import Candidate, Examination, ProctoringEvent
from .scoring import RISK_DISCLAIMER


def _format_duration(seconds: int) -> str:
    mins, secs = divmod(max(0, int(seconds)), 60)
    hrs, mins = divmod(mins, 60)
    if hrs > 0:
        return f"{hrs}h {mins}m {secs}s"
    return f"{mins}m {secs}s"


def _format_ts(dt: datetime | None) -> str:
    if dt is None:
        return "N/A"
    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=timezone.utc)
    return dt.astimezone().strftime("%Y-%m-%d %H:%M:%S")


def generate_exam_report_pdf(
    candidate: Candidate,
    exam: Examination,
    events: List[ProctoringEvent],
) -> Path:
    """Create a comprehensive PDF examination & proctoring report and return its file path."""
    filename = f"report_exam_{exam.id}_candidate_{candidate.id}.pdf"
    output_path = REPORTS_DIR / filename

    doc = SimpleDocTemplate(
        str(output_path),
        pagesize=letter,
        rightMargin=0.6 * inch,
        leftMargin=0.6 * inch,
        topMargin=0.6 * inch,
        bottomMargin=0.6 * inch,
    )

    styles = getSampleStyleSheet()
    title_style = ParagraphStyle(
        "ReportTitle",
        parent=styles["Heading1"],
        fontSize=18,
        textColor=colors.HexColor("#1e293b"),
        spaceAfter=6,
    )
    subtitle_style = ParagraphStyle(
        "ReportSubTitle",
        parent=styles["Normal"],
        fontSize=10,
        textColor=colors.HexColor("#475569"),
        spaceAfter=14,
    )
    section_style = ParagraphStyle(
        "SectionHeader",
        parent=styles["Heading2"],
        fontSize=12,
        textColor=colors.HexColor("#1e3a8a"),
        spaceBefore=12,
        spaceAfter=6,
    )
    body_style = ParagraphStyle(
        "BodySmall",
        parent=styles["Normal"],
        fontSize=9,
        leading=12,
        textColor=colors.HexColor("#1e293b"),
    )
    disclaimer_style = ParagraphStyle(
        "Disclaimer",
        parent=styles["Normal"],
        fontSize=8.5,
        leading=11,
        textColor=colors.HexColor("#7c2d12"),
        backColor=colors.HexColor("#fff7ed"),
        borderPadding=6,
    )

    elements = []

    # Header
    elements.append(Paragraph("ProctorGuard AI — Examination & Proctoring Report", title_style))
    elements.append(
        Paragraph(
            f"Generated: {_format_ts(datetime.now(timezone.utc))} | Examination ID: #{exam.id}",
            subtitle_style,
        )
    )

    # Disclaimer
    elements.append(Paragraph(RISK_DISCLAIMER, disclaimer_style))
    elements.append(Spacer(1, 10))

    # Candidate & Exam Summary
    elements.append(Paragraph("1. Candidate & Examination Details", section_style))
    summary_data = [
        ["Candidate Name", candidate.name, "Candidate ID", f"#{candidate.id}"],
        ["Candidate Email", candidate.email, "Exam Status", exam.status.replace("_", " ").title()],
        ["Start Time", _format_ts(exam.start_time), "End Time", _format_ts(exam.end_time)],
        ["Total Duration", _format_duration(exam.duration_seconds), "Webcam Consent", "Granted" if exam.consent_webcam else "Not Granted"],
    ]
    summary_table = Table(summary_data, colWidths=[1.4 * inch, 2.2 * inch, 1.4 * inch, 2.1 * inch])
    summary_table.setStyle(
        TableStyle(
            [
                ("BACKGROUND", (0, 0), (0, -1), colors.HexColor("#f1f5f9")),
                ("BACKGROUND", (2, 0), (2, -1), colors.HexColor("#f1f5f9")),
                ("FONTNAME", (0, 0), (-1, -1), "Helvetica"),
                ("FONTNAME", (0, 0), (0, -1), "Helvetica-Bold"),
                ("FONTNAME", (2, 0), (2, -1), "Helvetica-Bold"),
                ("FONTSIZE", (0, 0), (-1, -1), 9),
                ("TEXTCOLOR", (0, 0), (-1, -1), colors.HexColor("#0f172a")),
                ("GRID", (0, 0), (-1, -1), 0.5, colors.HexColor("#cbd5e1")),
                ("VALIGN", (0, 0), (-1, -1), "MIDDLE"),
                ("PADDING", (0, 0), (-1, -1), 6),
            ]
        )
    )
    elements.append(summary_table)

    # Academic Score Breakdown
    elements.append(Paragraph("2. Assessment Performance", section_style))
    score_pct = f"{exam.score:.1f}%"
    perf_data = [
        ["Total Questions", "Attempted", "Correct", "Incorrect", "Final Score"],
        [
            str(exam.total_questions),
            str(exam.attempted_count),
            str(exam.correct_count),
            str(exam.incorrect_count),
            score_pct,
        ],
    ]
    perf_table = Table(perf_data, colWidths=[1.42 * inch] * 5)
    perf_table.setStyle(
        TableStyle(
            [
                ("BACKGROUND", (0, 0), (-1, 0), colors.HexColor("#1e3a8a")),
                ("TEXTCOLOR", (0, 0), (-1, 0), colors.white),
                ("FONTNAME", (0, 0), (-1, 0), "Helvetica-Bold"),
                ("FONTNAME", (0, 1), (-1, 1), "Helvetica"),
                ("FONTSIZE", (0, 0), (-1, -1), 9.5),
                ("ALIGN", (0, 0), (-1, -1), "CENTER"),
                ("GRID", (0, 0), (-1, -1), 0.5, colors.HexColor("#cbd5e1")),
                ("PADDING", (0, 0), (-1, -1), 7),
            ]
        )
    )
    elements.append(perf_table)

    # Proctoring & Risk Summary
    elements.append(Paragraph("3. Proctoring & Risk Assessment Summary", section_style))
    proc_data = [
        ["Risk Score (0–100)", f"{exam.risk_score} ({exam.risk_level})", "Final Monitoring Status", exam.monitoring_status],
        ["Human Review Status", exam.human_review_status, "Total Monitoring Events", str(len(events))],
        ["Total Tab Switches", str(exam.tab_switch_count), "Full-Screen Exits", str(exam.fullscreen_exit_count)],
        ["Face Absence Count", str(exam.face_absence_count), "Total Face Absence Duration", f"{exam.face_absence_duration_sec:.1f}s"],
        ["Multiple-Face Detections", str(exam.multiple_face_count), "Unusual Head Movements", str(exam.head_movement_count)],
    ]
    proc_table = Table(proc_data, colWidths=[1.7 * inch, 1.85 * inch, 1.8 * inch, 1.75 * inch])
    proc_table.setStyle(
        TableStyle(
            [
                ("BACKGROUND", (0, 0), (0, -1), colors.HexColor("#f1f5f9")),
                ("BACKGROUND", (2, 0), (2, -1), colors.HexColor("#f1f5f9")),
                ("FONTNAME", (0, 0), (0, -1), "Helvetica-Bold"),
                ("FONTNAME", (2, 0), (2, -1), "Helvetica-Bold"),
                ("FONTSIZE", (0, 0), (-1, -1), 9),
                ("GRID", (0, 0), (-1, -1), 0.5, colors.HexColor("#cbd5e1")),
                ("PADDING", (0, 0), (-1, -1), 6),
            ]
        )
    )
    elements.append(proc_table)

    if exam.human_review_notes:
        elements.append(Spacer(1, 6))
        elements.append(
            Paragraph(f"<b>Human Reviewer Notes:</b> {exam.human_review_notes}", body_style)
        )

    # Event Timeline
    elements.append(Paragraph("4. Chronological Monitoring Event Timeline", section_style))
    if not events:
        elements.append(Paragraph("No proctoring events were recorded during this session.", body_style))
    else:
        timeline_rows = [["Time", "Event Type", "Severity", "Source", "Description"]]
        for ev in events:
            t_str = _format_ts(ev.timestamp).split(" ")[-1]
            timeline_rows.append(
                [
                    Paragraph(t_str, body_style),
                    Paragraph(ev.event_type.replace("_", " ").title(), body_style),
                    Paragraph(ev.severity.upper(), body_style),
                    Paragraph(ev.source, body_style),
                    Paragraph(ev.description, body_style),
                ]
            )
        timeline_table = Table(
            timeline_rows,
            colWidths=[0.85 * inch, 1.45 * inch, 0.75 * inch, 0.9 * inch, 3.15 * inch],
            repeatRows=1,
        )
        timeline_table.setStyle(
            TableStyle(
                [
                    ("BACKGROUND", (0, 0), (-1, 0), colors.HexColor("#0f172a")),
                    ("TEXTCOLOR", (0, 0), (-1, 0), colors.white),
                    ("FONTNAME", (0, 0), (-1, 0), "Helvetica-Bold"),
                    ("FONTSIZE", (0, 0), (-1, 0), 8.5),
                    ("GRID", (0, 0), (-1, -1), 0.4, colors.HexColor("#cbd5e1")),
                    ("VALIGN", (0, 0), (-1, -1), "TOP"),
                    ("PADDING", (0, 0), (-1, -1), 5),
                ]
            )
        )
        elements.append(timeline_table)

    doc.build(elements)
    return output_path
