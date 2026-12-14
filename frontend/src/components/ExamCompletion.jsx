import React, { useState } from 'react';
import {
  CheckCircle2,
  Download,
  FileText,
  LayoutDashboard,
  RotateCcw,
  ShieldAlert,
  Trash2,
} from 'lucide-react';
import { api } from '../api';

function formatDuration(sec) {
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${m}m ${s}s`;
}

export default function ExamCompletion({ reportSummary, onRestart, onOpenAdmin }) {
  const { examination, events, disclaimer } = reportSummary;
  const [deleted, setDeleted] = useState(false);
  const [deleting, setDeleting] = useState(false);

  const handleDeleteMyData = async () => {
    if (!window.confirm('Permanently delete this examination and all monitoring logs/snapshots?')) {
      return;
    }
    setDeleting(true);
    try {
      await api.deleteExamData(examination.id);
      setDeleted(true);
    } catch (err) {
      alert(`Failed to delete data: ${err.message}`);
    } finally {
      setDeleting(false);
    }
  };

  if (deleted) {
    return (
      <div className="mx-auto max-w-2xl px-4 py-16 text-center">
        <div className="rounded-2xl border border-slate-200 bg-white p-8 shadow-sm">
          <CheckCircle2 className="mx-auto h-12 w-12 text-emerald-600" />
          <h2 className="mt-4 text-xl font-bold text-slate-900">
            Examination & Monitoring Data Deleted
          </h2>
          <p className="mt-2 text-sm text-slate-600">
            All records, proctoring events, snapshots, and generated PDF reports for Examination #{examination.id} have been permanently removed.
          </p>
          <button
            onClick={onRestart}
            className="mt-6 inline-flex items-center gap-2 rounded-lg bg-indigo-600 px-5 py-2.5 text-sm font-semibold text-white hover:bg-indigo-700"
          >
            <RotateCcw className="h-4 w-4" />
            Return to Candidate Portal
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-4xl px-4 py-10 sm:px-6">
      <div className="rounded-2xl border border-slate-200 bg-white p-8 shadow-sm">
        <div className="flex flex-col items-start justify-between gap-4 border-b border-slate-200 pb-6 sm:flex-row sm:items-center">
          <div className="flex items-center gap-3">
            <div className="flex h-12 w-12 items-center justify-center rounded-full bg-emerald-100 text-emerald-700">
              <CheckCircle2 className="h-7 w-7" />
            </div>
            <div>
              <h1 className="text-2xl font-bold text-slate-900">
                Examination Submitted
              </h1>
              <p className="text-sm text-slate-600">
                {examination.candidate_name} ({examination.candidate_email}) • Exam #{examination.id}
              </p>
            </div>
          </div>
          <span className="rounded-full bg-slate-100 px-3 py-1 text-xs font-semibold text-slate-700">
            {examination.status === 'auto_submitted' ? 'Auto-Submitted (Time Expired)' : 'Submitted Manually'}
          </span>
        </div>

        {/* Performance KPIs */}
        <div className="mt-6 grid grid-cols-2 gap-4 sm:grid-cols-4">
          <div className="rounded-xl border border-slate-200 bg-slate-50 p-4">
            <p className="text-xs font-medium text-slate-500">Final Score</p>
            <p className="mt-1 text-2xl font-bold text-indigo-700">{examination.score.toFixed(1)}%</p>
            <p className="text-xs text-slate-500">
              {examination.correct_count}/{examination.total_questions} correct
            </p>
          </div>
          <div className="rounded-xl border border-slate-200 bg-slate-50 p-4">
            <p className="text-xs font-medium text-slate-500">Questions Attempted</p>
            <p className="mt-1 text-2xl font-bold text-slate-900">
              {examination.attempted_count}/{examination.total_questions}
            </p>
            <p className="text-xs text-slate-500">{examination.incorrect_count} incorrect</p>
          </div>
          <div className="rounded-xl border border-slate-200 bg-slate-50 p-4">
            <p className="text-xs font-medium text-slate-500">Duration</p>
            <p className="mt-1 text-2xl font-bold text-slate-900">
              {formatDuration(examination.duration_seconds)}
            </p>
            <p className="text-xs text-slate-500">Completed</p>
          </div>
          <div className="rounded-xl border border-slate-200 bg-slate-50 p-4">
            <p className="text-xs font-medium text-slate-500">Proctoring Risk Score</p>
            <p className="mt-1 text-2xl font-bold text-slate-900">
              {examination.risk_score}{' '}
              <span className="text-sm font-semibold text-slate-600">({examination.risk_level})</span>
            </p>
            <p className="text-xs text-slate-500">{events.length} logged events</p>
          </div>
        </div>

        <div className="mt-6 flex items-start gap-3 rounded-xl border border-amber-200 bg-amber-50 p-4 text-xs text-amber-900">
          <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" />
          <p>{disclaimer}</p>
        </div>

        <div className="mt-6 flex flex-wrap items-center justify-between gap-3 pt-2">
          <div className="flex flex-wrap gap-3">
            <a
              href={api.getPdfReportUrl(examination.id)}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-2 rounded-lg bg-indigo-600 px-4 py-2.5 text-sm font-semibold text-white shadow-sm hover:bg-indigo-700"
            >
              <Download className="h-4 w-4" />
              Download PDF Report
            </a>
            <button
              onClick={onOpenAdmin}
              className="inline-flex items-center gap-2 rounded-lg border border-slate-300 bg-white px-4 py-2.5 text-sm font-semibold text-slate-700 hover:bg-slate-50"
            >
              <LayoutDashboard className="h-4 w-4" />
              Inspect in Admin Dashboard
            </button>
          </div>

          <div className="flex flex-wrap gap-3">
            <button
              onClick={handleDeleteMyData}
              disabled={deleting}
              className="inline-flex items-center gap-2 rounded-lg border border-rose-200 bg-rose-50 px-4 py-2.5 text-sm font-medium text-rose-700 hover:bg-rose-100"
            >
              <Trash2 className="h-4 w-4" />
              {deleting ? 'Deleting...' : 'Delete My Monitoring Data'}
            </button>
            <button
              onClick={onRestart}
              className="inline-flex items-center gap-2 rounded-lg border border-slate-300 bg-white px-4 py-2.5 text-sm font-medium text-slate-700 hover:bg-slate-50"
            >
              <FileText className="h-4 w-4" />
              New Assessment
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
