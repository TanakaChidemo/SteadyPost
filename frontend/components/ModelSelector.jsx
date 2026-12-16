"use client";

import React from "react";

export const DEFAULT_MODEL_LIST = [
  { id: "groq", label: "Groq", model: "openai/gpt-oss-20b", configured: true },
  { id: "openrouter", label: "OpenRouter", model: "openrouter/auto", configured: true },
  { id: "gemini", label: "Google Gemini", model: "gemini-3.5-flash", configured: true },
];

export const PROVIDER_THEMES = {
  groq: {
    badge: "bg-emerald-500/10 text-emerald-300 border-emerald-500/30",
    active: "border-emerald-500 bg-emerald-950/50 text-emerald-200 ring-1 ring-emerald-500/30",
    icon: "⚡",
    name: "Groq",
  },
  openrouter: {
    badge: "bg-purple-500/10 text-purple-300 border-purple-500/30",
    active: "border-purple-500 bg-purple-950/50 text-purple-200 ring-1 ring-purple-500/30",
    icon: "🌐",
    name: "OpenRouter",
  },
  gemini: {
    badge: "bg-sky-500/10 text-sky-300 border-sky-500/30",
    active: "border-sky-500 bg-sky-950/50 text-sky-200 ring-1 ring-sky-500/30",
    icon: "✨",
    name: "Google Gemini",
  },
  openai: {
    badge: "bg-teal-500/10 text-teal-300 border-teal-500/30",
    active: "border-teal-500 bg-teal-950/50 text-teal-200 ring-1 ring-teal-500/30",
    icon: "🤖",
    name: "OpenAI",
  },
  template: {
    badge: "bg-amber-950/40 text-amber-300 border-amber-700/60",
    active: "border-amber-500 bg-amber-950/40 text-amber-200",
    icon: "📝",
    name: "Template Fallback",
  },
  local: {
    badge: "bg-amber-950/40 text-amber-300 border-amber-700/60",
    active: "border-amber-500 bg-amber-950/40 text-amber-200",
    icon: "📝",
    name: "SteadyPost Fallback",
  },
};

export function getProviderTheme(providerId, fallbackLabel) {
  return (
    PROVIDER_THEMES[providerId] || {
      badge: "bg-indigo-500/10 text-indigo-300 border-indigo-500/30",
      active: "border-indigo-500 bg-indigo-950/50 text-indigo-200",
      icon: "🤖",
      name: fallbackLabel || providerId || "AI Model",
    }
  );
}

export function ProviderBadge({ provider, label, model, className = "" }) {
  if (!provider) return null;
  const theme = getProviderTheme(provider, label);
  return (
    <span
      className={`inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-semibold border ${theme.badge} ${className}`}
      title={model ? `${theme.name} (${model})` : theme.name}
    >
      <span>{theme.icon}</span>
      <span>{label || theme.name}</span>
      {model && provider !== "template" && provider !== "local" && (
        <span className="opacity-70 font-mono hidden sm:inline">· {model}</span>
      )}
    </span>
  );
}

export function FailoverNoticeBanner({ notice, className = "" }) {
  if (!notice) return null;
  return (
    <div
      role="status"
      className={`flex items-start gap-2 px-3 py-2 rounded-md bg-amber-500/10 border border-amber-500/30 text-[11px] text-amber-200 leading-relaxed ${className}`}
    >
      <span className="shrink-0 mt-0.5">⚠️</span>
      <span>{notice}</span>
    </div>
  );
}

export function ModelSelector({
  value = "auto",
  onChange,
  models = DEFAULT_MODEL_LIST,
  nextProvider = "groq",
  compact = false,
  className = "",
}) {
  const list = Array.isArray(models) && models.length > 0 ? models : DEFAULT_MODEL_LIST;
  const nextTheme = getProviderTheme(nextProvider);

  return (
    <div
      className={`rounded-lg bg-slate-950/80 border border-slate-800 ${
        compact ? "p-2.5" : "p-3"
      } ${className}`}
    >
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 mb-2">
        <div className="flex items-center gap-2">
          <span className="text-[11px] font-semibold text-slate-300 uppercase tracking-wider">
            AI Model
          </span>
          {value === "auto" ? (
            <span className="text-[11px] text-slate-400">
              Round-robin · Next up:{" "}
              <span className="text-indigo-300 font-semibold">
                {nextTheme.icon} {nextTheme.name}
              </span>
            </span>
          ) : (
            <span className="text-[11px] text-slate-400">
              Pinned manually{" "}
              <span className="text-slate-500">(auto-failover enabled)</span>
            </span>
          )}
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-1.5">
        <button
          type="button"
          onClick={() => onChange?.("auto")}
          className={`flex items-center gap-1.5 px-2.5 py-1.5 rounded-md border text-xs font-semibold transition ${
            value === "auto"
              ? "border-indigo-500 bg-indigo-950/60 text-indigo-200 ring-1 ring-indigo-500/40"
              : "border-slate-800 bg-slate-900/70 text-slate-400 hover:border-slate-700 hover:text-slate-200"
          }`}
          title="Rotates automatically across configured AI models one at a time"
        >
          <span>🔄</span>
          <span>Auto (Round-Robin)</span>
        </button>

        {list.map((m) => {
          const theme = getProviderTheme(m.id, m.label);
          const isSelected = value === m.id;
          const isUnconfigured = m.configured === false;

          return (
            <button
              key={m.id}
              type="button"
              onClick={() => onChange?.(m.id)}
              title={
                isUnconfigured
                  ? `${theme.name} API key is not configured — will automatically fail over to another model if selected`
                  : `Use ${theme.name} (${m.model})`
              }
              className={`flex items-center gap-1.5 px-2.5 py-1.5 rounded-md border text-xs font-semibold transition ${
                isSelected
                  ? theme.active
                  : "border-slate-800 bg-slate-900/70 text-slate-400 hover:border-slate-700 hover:text-slate-200"
              } ${isUnconfigured && !isSelected ? "opacity-60" : ""}`}
            >
              <span>{theme.icon}</span>
              <span>{m.label || theme.name}</span>
              {isUnconfigured && (
                <span className="text-[10px] text-slate-500 font-normal">(off)</span>
              )}
            </button>
          );
        })}
      </div>
    </div>
  );
}
