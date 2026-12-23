"use client";

import React, { useEffect, useState } from "react";
import { api } from "../lib/apiClient";
import { useAppStore } from "../lib/store";
import { SparklesIcon, RefreshIcon, SpinnerIcon, CheckIcon } from "./Icons";

const CHANNEL_OPTIONS = [
  { id: "instagram", label: "Instagram" },
  { id: "facebook", label: "Facebook" },
  { id: "twitter", label: "Twitter / X" },
  { id: "linkedin", label: "LinkedIn" },
  { id: "gbp", label: "Google Business" },
];

export function FeedbackLoopPanel() {
  const { authReady, user, currentWorkspace, addToast } = useAppStore();
  const [expanded, setExpanded] = useState(false);
  const [loadingSummary, setLoadingSummary] = useState(false);
  const [summary, setSummary] = useState(null);

  const [topic, setTopic] = useState("");
  const [channel, setChannel] = useState("instagram");
  const [comparing, setComparing] = useState(false);
  const [activeComparison, setActiveComparison] = useState(null);
  const [voting, setVoting] = useState(false);

  async function loadSummary() {
    if (!authReady || !user || !currentWorkspace?.id) return;
    setLoadingSummary(true);
    try {
      const data = await api.feedback.summary();
      setSummary(data);
    } catch {
      // Non-blocking
    } finally {
      setLoadingSummary(false);
    }
  }

  useEffect(() => {
    if (expanded) {
      loadSummary();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [expanded, authReady, user, currentWorkspace?.id]);

  async function handleCompare(e) {
    e?.preventDefault();
    if (!topic.trim()) {
      return addToast("error", "Enter a topic or idea to compare");
    }
    setComparing(true);
    try {
      const res = await api.feedback.compare({
        topic: topic.trim(),
        channel,
      });
      setActiveComparison(res.comparison);
    } catch (err) {
      addToast("error", err.response?.data?.error || "Failed to generate comparison");
    } finally {
      setComparing(false);
    }
  }

  async function handleVote(winner) {
    if (!activeComparison?.id) return;
    setVoting(true);
    try {
      const res = await api.feedback.vote(activeComparison.id, { winner });
      setActiveComparison(res.comparison);
      setSummary((prev) =>
        prev ? { ...prev, evaluationStats: res.evaluationStats } : prev
      );
      addToast("success", "Vote recorded and revealed");
    } catch (err) {
      addToast("error", err.response?.data?.error || "Failed to record vote");
    } finally {
      setVoting(false);
    }
  }

  if (!user || !currentWorkspace) return null;

  const perf = summary?.performanceContext;
  const cal = summary?.calibration;
  const evalStats = summary?.evaluationStats;

  return (
    <section className="mt-6 rounded-2xl border border-line bg-surface p-4 space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
        <div>
          <h2 className="text-sm font-bold text-fg flex items-center gap-2">
            <SparklesIcon className="w-4 h-4 text-accent-fg" />
            <span>Plan → Learn Feedback Loop</span>
          </h2>
          <p className="text-[11px] text-muted mt-0.5">
            Feeds top &amp; bottom performing posts back into draft generation and calibrates engagement predictions.
          </p>
        </div>

        <button
          type="button"
          onClick={() => setExpanded((v) => !v)}
          className="px-3 py-1.5 rounded-lg border border-line bg-canvas text-xs font-semibold text-fg hover:border-indigo-500/50 transition self-start"
        >
          {expanded ? "Hide learning loop" : "Open learning loop & blind test"}
        </button>
      </div>

      {expanded && (
        <div className="space-y-5 pt-2 border-t border-line">
          <div className="flex items-center justify-between">
            <div className="flex flex-wrap gap-2 text-[11px]">
              <span className="px-2 py-1 rounded bg-canvas border border-line text-fg">
                Metrics samples: <strong>{perf?.sampleCount || 0}</strong>
              </span>
              <span className="px-2 py-1 rounded bg-canvas border border-line text-fg">
                Avg engagement: <strong>{perf?.avgScore || 0}</strong>
              </span>
              <span className="px-2 py-1 rounded bg-canvas border border-line text-fg">
                Calibrated predictions: <strong>{cal?.evaluatedCount || 0}</strong>
                {cal?.evaluatedCount > 0 ? ` (MAE ${cal.meanAbsError}, bias ${cal.biasApplied >= 0 ? "+" : ""}${cal.biasApplied})` : ""}
              </span>
              {evalStats?.totalVoted > 0 && (
                <span className="px-2 py-1 rounded bg-emerald-500/10 border border-emerald-500/30 text-emerald-700 dark:text-emerald-300">
                  Loop win rate: <strong>{evalStats.loopWinRatePct}%</strong> ({evalStats.loopWins}W / {evalStats.baselineWins}L / {evalStats.ties}T)
                </span>
              )}
            </div>

            <button
              type="button"
              onClick={loadSummary}
              disabled={loadingSummary}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-line bg-canvas text-[11px] text-muted hover:text-fg"
            >
              <RefreshIcon className={`w-3 h-3 ${loadingSummary ? "animate-spin" : ""}`} />
              <span>Refresh</span>
            </button>
          </div>

          {perf?.hasData ? (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              <div className="p-3 rounded-xl bg-canvas border border-line space-y-2">
                <div className="text-xs font-semibold text-emerald-700 dark:text-emerald-300">
                  Top Performers (emulated in new drafts)
                </div>
                <div className="space-y-1.5">
                  {perf.topPerformers.map((p) => (
                    <div key={p.postId} className="p-2 rounded bg-surface border border-line text-[11px]">
                      <div className="flex items-center justify-between text-subtle mb-0.5">
                        <span className="uppercase font-semibold">{p.channel}</span>
                        <span className="font-semibold text-emerald-600 dark:text-emerald-400">
                          Score {p.actualScore}
                        </span>
                      </div>
                      <p className="text-fg line-clamp-2">{p.excerpt}</p>
                    </div>
                  ))}
                </div>
              </div>

              <div className="p-3 rounded-xl bg-canvas border border-line space-y-2">
                <div className="text-xs font-semibold text-amber-700 dark:text-amber-300">
                  Underperformers (patterns avoided)
                </div>
                {perf.bottomPerformers.length > 0 ? (
                  <div className="space-y-1.5">
                    {perf.bottomPerformers.map((p) => (
                      <div key={p.postId} className="p-2 rounded bg-surface border border-line text-[11px]">
                        <div className="flex items-center justify-between text-subtle mb-0.5">
                          <span className="uppercase font-semibold">{p.channel}</span>
                          <span className="font-semibold text-amber-600 dark:text-amber-400">
                            Score {p.actualScore}
                          </span>
                        </div>
                        <p className="text-fg line-clamp-2">{p.excerpt}</p>
                      </div>
                    ))}
                  </div>
                ) : (
                  <p className="text-[11px] text-muted">
                    Publish more posts with metrics to separate bottom performers from top performers.
                  </p>
                )}
              </div>
            </div>
          ) : (
            <div className="p-3 rounded-xl bg-canvas border border-line text-xs text-muted">
              No published posts with collected metrics yet. Once posts are published and metrics are recorded, top &amp; bottom performers will automatically inform new drafts.
            </div>
          )}

          {/* Blind Side-by-Side Comparison (#22 Acceptance Bar) */}
          <div className="p-4 rounded-xl bg-canvas border border-line space-y-3">
            <div>
              <h3 className="text-xs font-bold text-fg">
                Blind Side-by-Side Evaluation (Loop-Informed vs. Baseline)
              </h3>
              <p className="text-[11px] text-muted">
                Generates two drafts in randomized A/B order — one with performance feedback and one baseline without it. Pick the stronger draft before seeing which is which.
              </p>
            </div>

            <form onSubmit={handleCompare} className="flex flex-col sm:flex-row gap-2">
              <input
                type="text"
                value={topic}
                onChange={(e) => setTopic(e.target.value)}
                placeholder="e.g. Weekend iced caramel latte special"
                className="flex-1 px-3 py-2 rounded-md bg-surface border border-line text-xs text-fg focus:outline-none focus:border-indigo-500"
              />
              <select
                value={channel}
                onChange={(e) => setChannel(e.target.value)}
                className="px-3 py-2 rounded-md bg-surface border border-line text-xs text-fg focus:outline-none focus:border-indigo-500"
              >
                {CHANNEL_OPTIONS.map((ch) => (
                  <option key={ch.id} value={ch.id}>
                    {ch.label}
                  </option>
                ))}
              </select>
              <button
                type="submit"
                disabled={comparing || !perf?.hasData}
                title={!perf?.hasData ? "Publish at least one post with collected metrics first" : undefined}
                className="inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-md bg-indigo-600 hover:bg-indigo-500 disabled:opacity-60 text-white text-xs font-semibold transition"
              >
                {comparing ? (
                  <>
                    <SpinnerIcon className="w-3.5 h-3.5 animate-spin" />
                    <span>Generating...</span>
                  </>
                ) : (
                  <span>Run Blind Comparison</span>
                )}
              </button>
            </form>

            {activeComparison && (
              <div className="space-y-3 pt-2">
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  {["A", "B"].map((side) => {
                    const draft = side === "A" ? activeComparison.draftA : activeComparison.draftB;
                    const strategy = activeComparison.revealed
                      ? activeComparison.blindMapping?.[side]
                      : null;
                    const isWinner = activeComparison.winner === side;
                    return (
                      <div
                        key={side}
                        className={`p-3 rounded-lg border space-y-2 ${
                          isWinner
                            ? "border-emerald-500/60 bg-emerald-500/5"
                            : "border-line bg-surface"
                        }`}
                      >
                        <div className="flex items-center justify-between text-[11px]">
                          <span className="font-bold text-fg">
                            Draft {side}
                            {strategy && (
                              <span
                                className={`ml-2 px-1.5 py-0.5 rounded text-[10px] font-semibold ${
                                  strategy === "loop_informed"
                                    ? "bg-indigo-500/15 text-accent-fg"
                                    : "bg-surface-2 text-muted"
                                }`}
                              >
                                {strategy === "loop_informed" ? "Loop-Informed" : "Baseline"}
                              </span>
                            )}
                          </span>
                          {activeComparison.revealed && typeof draft.predictedScore === "number" && (
                            <span className="text-subtle">
                              Predicted score: <strong className="text-fg">{draft.predictedScore}</strong>
                            </span>
                          )}
                        </div>
                        <p className="text-xs text-fg whitespace-pre-wrap leading-relaxed">
                          {draft.body}
                        </p>
                        {draft.hashtags?.length > 0 && (
                          <div className="text-[11px] text-accent-fg">
                            {draft.hashtags.join(" ")}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>

                {!activeComparison.revealed ? (
                  <div className="flex flex-wrap items-center justify-center gap-2">
                    <button
                      type="button"
                      disabled={voting}
                      onClick={() => handleVote("A")}
                      className="px-3.5 py-1.5 rounded-md bg-surface border border-line hover:border-indigo-500 text-xs font-semibold text-fg"
                    >
                      Draft A is better
                    </button>
                    <button
                      type="button"
                      disabled={voting}
                      onClick={() => handleVote("tie")}
                      className="px-3.5 py-1.5 rounded-md bg-surface border border-line hover:border-subtle text-xs text-muted"
                    >
                      Tie
                    </button>
                    <button
                      type="button"
                      disabled={voting}
                      onClick={() => handleVote("B")}
                      className="px-3.5 py-1.5 rounded-md bg-surface border border-line hover:border-indigo-500 text-xs font-semibold text-fg"
                    >
                      Draft B is better
                    </button>
                  </div>
                ) : (
                  <div className="p-2.5 rounded-lg bg-emerald-500/10 border border-emerald-500/30 text-xs text-emerald-800 dark:text-emerald-200 flex items-center gap-2">
                    <CheckIcon className="w-4 h-4 shrink-0" />
                    <span>
                      Revealed:{" "}
                      <strong>
                        {activeComparison.winnerStrategy === "tie"
                          ? "Tie"
                          : activeComparison.winnerStrategy === "loop_informed"
                          ? "Loop-Informed draft won"
                          : "Baseline draft won"}
                      </strong>
                      {evalStats ? ` · Overall loop win rate: ${evalStats.loopWinRatePct}%` : ""}
                    </span>
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      )}
    </section>
  );
}
