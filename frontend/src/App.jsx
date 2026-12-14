import React, { useState } from 'react';
import { GraduationCap, LayoutDashboard, ShieldCheck } from 'lucide-react';
import AdminDashboard from './components/AdminDashboard';
import CandidateRegistration from './components/CandidateRegistration';
import ExamCompletion from './components/ExamCompletion';
import ExamInterface from './components/ExamInterface';

export default function App() {
  const [activePortal, setActivePortal] = useState('candidate'); // 'candidate' | 'admin'
  const [examSession, setExamSession] = useState(null); // { candidate, exam }
  const [reportSummary, setReportSummary] = useState(null);

  const isExamInProgress = activePortal === 'candidate' && examSession && !reportSummary;

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900">
      {/* Global Navigation (hidden during active exam to keep interface clean & distraction-free) */}
      {!isExamInProgress && (
        <nav className="sticky top-0 z-40 border-b border-slate-200 bg-white/95 backdrop-blur">
          <div className="mx-auto flex max-w-7xl items-center justify-between px-4 py-3 sm:px-6">
            <div className="flex items-center gap-2.5">
              <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-indigo-600 text-white shadow-sm">
                <ShieldCheck className="h-5 w-5" />
              </div>
              <div>
                <span className="text-base font-bold tracking-tight text-slate-900">
                  ProctorGuard AI
                </span>
                <span className="ml-2 hidden rounded bg-slate-100 px-2 py-0.5 text-[11px] font-semibold text-slate-600 sm:inline-block">
                  Recruitment Assessment Suite
                </span>
              </div>
            </div>

            <div className="flex items-center gap-2 rounded-xl bg-slate-100 p-1">
              <button
                type="button"
                onClick={() => setActivePortal('candidate')}
                className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-xs font-semibold transition ${
                  activePortal === 'candidate'
                    ? 'bg-white text-indigo-700 shadow-sm'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <GraduationCap className="h-4 w-4" />
                Candidate Portal
              </button>
              <button
                type="button"
                onClick={() => setActivePortal('admin')}
                className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-xs font-semibold transition ${
                  activePortal === 'admin'
                    ? 'bg-white text-indigo-700 shadow-sm'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <LayoutDashboard className="h-4 w-4" />
                Admin / Proctor Dashboard
              </button>
            </div>
          </div>
        </nav>
      )}

      {activePortal === 'admin' ? (
        <AdminDashboard />
      ) : reportSummary ? (
        <ExamCompletion
          reportSummary={reportSummary}
          onRestart={() => {
            setReportSummary(null);
            setExamSession(null);
          }}
          onOpenAdmin={() => setActivePortal('admin')}
        />
      ) : examSession ? (
        <ExamInterface
          candidate={examSession.candidate}
          exam={examSession.exam}
          onSubmitted={(summary) => setReportSummary(summary)}
        />
      ) : (
        <CandidateRegistration
          onExamStarted={(session) => {
            setReportSummary(null);
            setExamSession(session);
          }}
        />
      )}
    </div>
  );
}
