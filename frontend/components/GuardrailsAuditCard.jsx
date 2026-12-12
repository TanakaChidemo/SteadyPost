"use client";

import React from "react";
import { SpinnerIcon } from "./Icons";

const ISSUE_LABELS = {
  banned_claims: "Banned claim",
  missing_disclosures: "Missing disclosure",
  tone_mismatch: "Tone",
};

// One flagged item: what was wrong, the words that matched, and how to fix it.
function GuardrailIssue({ issue }) {
  const quoted = issue.matchedText || issue.phrase;
  const fixes = [issue.suggestedFix, ...(Array.isArray(issue.suggestions) ? issue.suggestions : [])].filter(Boolean);
  return (
    <div className="flex items-start gap-1.5">
      <span>•</span>
      <div className="space-y-0.5 min-w-0 break-words">
        <div>
          {ISSUE_LABELS[issue.category] && <span className="font-semibold">{ISSUE_LABELS[issue.category]}: </span>}
          {issue.message || issue.reason || "Policy violation"}
        </div>
        {quoted && (
          <div className="text-rose-200/80">
            Found: &ldquo;{quoted}&rdquo;
          </div>
        )}
        {fixes.map((fix, i) => (
          <div key={i} className="text-slate-300">
            Fix: {fix}
          </div>
        ))}
      </div>
    </div>
  );
}

/**
 * A brand guardrails report (F09): score, the three checks, and each flagged
 * item. Shared by the AI modal and the Publishing Pipeline.
 */
export function GuardrailsAuditCard({ report, onReaudit, loading }) {
  if (!report && !loading) {
    if (!onReaudit) return null;
    return (
      <div className="pt-2 flex items-center justify-between">
        <span className="text-[11px] text-slate-400 italic">Not audited yet</span>
        <button
          type="button"
          onClick={onReaudit}
          className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-900 border border-slate-800 hover:border-slate-700 text-xs font-semibold text-slate-300 transition"
        >
          <span>🛡️</span>
          <span>Check Brand Guardrails (F09)</span>
        </button>
      </div>
    );
  }

  if (loading) {
    return (
      <div className="p-3 rounded-lg bg-slate-950 border border-slate-800 text-xs text-slate-400 flex items-center gap-2">
        <SpinnerIcon className="w-3.5 h-3.5 animate-spin text-indigo-400" />
        <span>Auditing variant against brand voice & safety guardrails...</span>
      </div>
    );
  }

  return (
    <div className="p-3.5 rounded-lg bg-slate-950 border border-slate-800 space-y-2 text-xs">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2">
          <span className="text-emerald-400">🛡️</span>
          <span className="font-bold text-white text-xs">Brand Guardrails & Voice Audit (F09)</span>
        </div>
        <div className="flex items-center gap-2">
          <span
            className={`text-xs font-bold px-2.5 py-0.5 rounded-full ${
              report.passed
                ? "bg-emerald-500/10 text-emerald-300 border border-emerald-500/30"
                : "bg-rose-500/10 text-rose-300 border border-rose-500/30"
            }`}
          >
            Score: {report.score}/100 — {report.passed ? "PASSED" : "ISSUES FLAGGED"}
          </span>
          {onReaudit && (
            <button
              onClick={onReaudit}
              className="text-[11px] text-slate-400 hover:text-slate-200 underline"
            >
              Re-check
            </button>
          )}
        </div>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 pt-1 text-[11px]">
        <div className="p-2 rounded bg-slate-900/60 border border-slate-800">
          <span className="text-[10px] uppercase font-bold text-slate-400 block">Tone Match</span>
          <span className={report.tone?.passed ? "text-emerald-400 font-semibold" : "text-amber-400 font-semibold"}>
            {report.tone?.passed ? "✓ Matches Tone" : "✗ Tone Drift Detected"}
          </span>
          <span className="text-slate-400 block text-[10px]">
            Target: {report.tone?.targetTone?.join(", ") || "profile tone"}
          </span>
        </div>

        <div className="p-2 rounded bg-slate-900/60 border border-slate-800">
          <span className="text-[10px] uppercase font-bold text-slate-400 block">Banned Claims</span>
          <span className={report.bannedClaims?.passed ? "text-emerald-400 font-semibold" : "text-rose-400 font-semibold"}>
            {report.bannedClaims?.passed ? "✓ Clear" : `✗ ${report.bannedClaims?.violations?.length} Violation(s)`}
          </span>
          <span className="text-slate-400 block text-[10px]">
            No unauthorized guarantees or policy violations
          </span>
        </div>

        <div className="p-2 rounded bg-slate-900/60 border border-slate-800">
          <span className="text-[10px] uppercase font-bold text-slate-400 block">Disclosures</span>
          <span className={report.disclosures?.passed ? "text-emerald-400 font-semibold" : "text-amber-400 font-semibold"}>
            {report.disclosures?.passed ? "✓ Clear" : "✗ Missing Disclosures"}
          </span>
          <span className="text-slate-400 block text-[10px]">
            FTC / affiliate disclosure enforcement
          </span>
        </div>
      </div>

      {report.evaluatedAt && (
        <div className="text-[10px] text-slate-500">Checked {new Date(report.evaluatedAt).toLocaleString()}</div>
      )}

      {report.violations?.length > 0 && (
        <div className="p-2 rounded bg-rose-500/10 border border-rose-500/20 text-rose-300 text-[11px] space-y-1">
          <span className="font-bold block">Items Requiring Attention:</span>
          {report.violations.map((v, i) => (
            <GuardrailIssue key={i} issue={v} />
          ))}
        </div>
      )}

      <div className="text-[10px] text-slate-400 flex items-center justify-between border-t border-slate-900 pt-1">
        <span>Approval remains mandatory even when guardrails pass.</span>
        <span className="text-indigo-400 font-medium">Safety Net Active</span>
      </div>
    </div>
  );
}
