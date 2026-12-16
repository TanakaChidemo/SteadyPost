"use client";

import React, { useEffect, useRef, useState } from "react";
import { ClockIcon } from "./Icons";
import { nextHourLocal, scheduleError } from "../lib/postList";

/**
 * "Publish later": opens a small box to pick a date and time, then calls
 * `onConfirm(iso, localValue)`. `initial` is a datetime-local value to start
 * from, such as a draft's saved time.
 */
export function ScheduleButton({ className = "", label = "Publish later", confirmLabel = "Schedule", initial = "", disabled = false, busy = false, onConfirm }) {
  const [open, setOpen] = useState(false);
  const [when, setWhen] = useState("");
  const [error, setError] = useState("");
  const boxRef = useRef(null);

  useEffect(() => {
    if (!open) return undefined;
    const onDown = (e) => {
      if (!boxRef.current?.contains(e.target)) setOpen(false);
    };
    const onKey = (e) => e.key === "Escape" && setOpen(false);
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  function toggle() {
    if (!open) {
      // Start from the saved time if it's still ahead, else the next hour.
      setWhen(initial && !scheduleError(initial) ? initial : nextHourLocal());
      setError("");
    }
    setOpen(!open);
  }

  function confirm() {
    const problem = scheduleError(when);
    if (problem) return setError(problem);
    setOpen(false);
    onConfirm?.(new Date(when).toISOString(), when);
  }

  return (
    <div ref={boxRef} className={`relative ${className}`}>
      <button
        type="button"
        onClick={toggle}
        disabled={disabled || busy}
        aria-expanded={open}
        className="w-full flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-md bg-surface-2 hover:bg-line border border-line text-xs font-semibold text-fg transition disabled:opacity-50 disabled:cursor-not-allowed whitespace-nowrap"
      >
        <ClockIcon className="w-3.5 h-3.5" />
        <span>{label}</span>
      </button>
      {open && (
        <div className="absolute left-1/2 -translate-x-1/2 sm:left-auto sm:right-0 sm:translate-x-0 top-full mt-1.5 z-30 w-64 p-3 rounded-lg bg-surface border border-line shadow-xl shadow-black/20 space-y-2">
          <label htmlFor="publish-later-at" className="block text-[11px] font-medium text-muted">
            Publish on
          </label>
          <input
            id="publish-later-at"
            type="datetime-local"
            value={when}
            onChange={(e) => {
              setWhen(e.target.value);
              setError("");
            }}
            className="w-full px-2.5 py-1.5 rounded-md bg-canvas border border-line text-xs text-fg focus:outline-none focus:border-indigo-500"
          />
          {error && <p className="text-[11px] text-rose-700 dark:text-rose-300">{error}</p>}
          <div className="flex items-center justify-end gap-1.5 pt-0.5">
            <button type="button" onClick={() => setOpen(false)} className="px-2.5 py-1.5 rounded-md text-xs font-semibold text-muted hover:text-fg">
              Cancel
            </button>
            <button type="button" onClick={confirm} className="px-3 py-1.5 rounded-md gradient-brand text-white text-xs font-semibold">
              {confirmLabel}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
