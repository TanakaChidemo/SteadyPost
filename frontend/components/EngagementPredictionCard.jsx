"use client";

import React from "react";
import { SpinnerIcon, ClockIcon } from "./Icons";
import {
  formatLabel,
  formatLiftPct,
  formatSlotShort,
  scoreTier,
} from "../lib/engagementPrediction";

const TIER_BADGE_CLASSES = {
  emerald: "bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border-emerald-500/30",
  indigo: "bg-indigo-500/10 text-accent-fg border-indigo-500/30",
  amber: "bg-amber-500/10 text-amber-700 dark:text-amber-300 border-amber-500/30",
  rose: "bg-rose-500/10 text-rose-700 dark:text-rose-300 border-rose-500/30",
  neutral: "bg-surface-2 text-fg border-line",
};

/**
 * Pre-publish Engagement Prediction card (F06): predicted score vs account average,
 * recommended post format, top 3 posting time slots with one-click scheduling,
 * and explainable feature drivers.
 */
export function EngagementPredictionCard({
  prediction,
  loading = false,
  onRepredict,
  onApplyTimeSlot,
  appliedSlotIso = null,
}) {
  if (loading) {
    return (
      <div className="p-3.5 rounded-lg bg-canvas border border-line text-xs text-muted flex items-center gap-2">
        <SpinnerIcon className="w-3.5 h-3.5 animate-spin text-accent-fg" />
        <span>Scoring draft engagement & recommending best format and time slots…</span>
      </div>
    );
  }

  if (!prediction) return null;

  const tier = scoreTier(prediction.normalizedScore);
  const badgeClass = TIER_BADGE_CLASSES[tier.tone] || TIER_BADGE_CLASSES.neutral;
  const slots = Array.isArray(prediction.recommendedTimeSlots) ? prediction.recommendedTimeSlots : [];
  const drivers = Array.isArray(prediction.drivers) ? prediction.drivers : [];
  const currentFmt = prediction.currentFormat || prediction.featureSnapshot?.format;
  const recFmt = prediction.recommendedFormat;
  const recFmtMatch = (prediction.formatComparison || []).find((f) => f.format === recFmt);

  return (
    <div className="p-3.5 rounded-lg bg-canvas border border-line space-y-3 text-xs">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <span aria-hidden="true">📈</span>
          <span className="font-bold text-fg">Engagement Forecast (F06)</span>
          <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-surface border border-line text-muted">
            {prediction.modelVersion}
          </span>
        </div>

        <div className="flex items-center gap-2">
          <span className={`text-xs font-bold px-2.5 py-0.5 rounded-full border ${badgeClass}`}>
            {prediction.normalizedScore ?? "—"}/100 · {tier.label}
          </span>
          {onRepredict && (
            <button
              type="button"
              onClick={onRepredict}
              className="text-[11px] text-muted hover:text-fg underline"
            >
              Re-score
            </button>
          )}
        </div>
      </div>

      {/* Headline metrics row */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 text-[11px]">
        <div className="p-2.5 rounded bg-surface/60 border border-line">
          <span className="text-[10px] uppercase font-bold text-muted block">Predicted vs. Avg</span>
          <div className="flex items-baseline gap-1.5 mt-0.5">
            <span className="text-sm font-bold text-fg">{prediction.predictedScore}</span>
            <span
              className={`font-semibold ${
                (prediction.expectedLiftPct || 0) >= 0
                  ? "text-emerald-700 dark:text-emerald-400"
                  : "text-amber-700 dark:text-amber-400"
              }`}
            >
              {formatLiftPct(prediction.expectedLiftPct)}
            </span>
          </div>
          <span className="text-[10px] text-muted block">
            Account avg: {prediction.baselineScore ?? "—"} · Confidence: {prediction.confidence || "low"}
          </span>
        </div>

        <div className="p-2.5 rounded bg-surface/60 border border-line">
          <span className="text-[10px] uppercase font-bold text-muted block">Recommended Format</span>
          <div className="font-semibold text-fg mt-0.5">
            {prediction.recommendedFormatLabel || formatLabel(recFmt)}
          </div>
          <span className="text-[10px] text-muted block">
            {recFmt && currentFmt && recFmt === currentFmt
              ? "✓ Current format is optimal"
              : recFmtMatch && recFmtMatch.expectedLiftPct > 0
                ? `${formatLiftPct(recFmtMatch.expectedLiftPct)} vs ${formatLabel(currentFmt)}`
                : `Current: ${formatLabel(currentFmt)}`}
          </span>
        </div>

        <div className="p-2.5 rounded bg-surface/60 border border-line">
          <span className="text-[10px] uppercase font-bold text-muted block">History Basis</span>
          <div className="font-semibold text-fg mt-0.5">
            {prediction.coldStart
              ? "Starter prior model"
              : `${prediction.trainingSampleCount || prediction.historySampleCount || 0} past posts`}
          </div>
          <span className="text-[10px] text-muted block">
            {prediction.usesSimulatedHistory
              ? "Includes sandbox metrics"
              : prediction.coldStart
                ? "Personalizes after 8 published posts"
                : "Trained on workspace post history"}
          </span>
        </div>
      </div>

      {/* Recommended time slots */}
      {slots.length > 0 && (
        <div className="space-y-1.5">
          <div className="flex items-center gap-1.5 text-[11px] font-semibold text-fg">
            <ClockIcon className="w-3.5 h-3.5 text-accent-fg" />
            <span>Recommended posting slots</span>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
            {slots.map((slot, idx) => {
              const isApplied = appliedSlotIso && slot.nextOccurrenceIso === appliedSlotIso;
              return (
                <div
                  key={`${slot.dayOfWeek}-${slot.hour}-${idx}`}
                  className="p-2 rounded bg-surface/60 border border-line flex flex-col justify-between gap-1.5"
                >
                  <div>
                    <div className="flex items-center justify-between gap-1">
                      <span className="font-semibold text-fg text-[11px]">
                        {formatSlotShort(slot)}
                      </span>
                      <span className="text-[10px] font-semibold text-emerald-700 dark:text-emerald-400">
                        {formatLiftPct(slot.expectedLiftPct)}
                      </span>
                    </div>
                    <p className="text-[10px] text-muted mt-0.5 leading-snug">{slot.reason}</p>
                  </div>
                  {onApplyTimeSlot && slot.nextOccurrenceIso && (
                    <button
                      type="button"
                      onClick={() => onApplyTimeSlot(slot)}
                      className={`w-full py-1 px-2 rounded text-[10px] font-semibold border transition ${
                        isApplied
                          ? "bg-emerald-500/15 border-emerald-500/40 text-emerald-700 dark:text-emerald-300"
                          : "bg-indigo-500/10 hover:bg-indigo-500/20 border-indigo-500/30 text-accent-fg"
                      }`}
                    >
                      {isApplied ? "✓ Slot applied" : "Use this slot"}
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Key drivers */}
      {drivers.length > 0 && (
        <div className="space-y-1 pt-1 border-t border-line/70">
          <span className="text-[10px] uppercase font-bold text-muted block">Key Score Drivers</span>
          <ul className="space-y-1 text-[11px]">
            {drivers.map((d, idx) => (
              <li key={`${d.factor}-${idx}`} className="flex items-start justify-between gap-2">
                <span className="text-fg">• {d.message}</span>
                <span
                  className={`font-mono font-semibold whitespace-nowrap ${
                    d.impact === "positive"
                      ? "text-emerald-700 dark:text-emerald-400"
                      : "text-amber-700 dark:text-amber-400"
                  }`}
                >
                  {formatLiftPct(d.deltaPct)}
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
