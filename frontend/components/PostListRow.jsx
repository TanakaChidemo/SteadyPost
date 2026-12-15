"use client";

import React, { useEffect, useRef } from "react";

/**
 * One post in a short list: a thumbnail (or the platform icon), a line of its
 * text, and a line of details. Clicking it opens the post in place; `children`
 * is what shows when open.
 */
export function PostListRow({ id, icon, thumb, snippet, badges, meta, open, onToggle, highlighted = false, active = false, children }) {
  const panelId = id ? `${id}-body` : undefined;
  const rowRef = useRef(null);
  const wasOpen = useRef(open);
  // When a post is opened, bring it into view: near the bottom of a list it
  // would otherwise unfold out of sight.
  useEffect(() => {
    if (open && !wasOpen.current) {
      requestAnimationFrame(() => rowRef.current?.scrollIntoView({ behavior: "smooth", block: "nearest" }));
    }
    wasOpen.current = open;
  }, [open]);
  return (
    <div
      ref={rowRef}
      id={id}
      className={`rounded-lg border transition-shadow duration-500 ${
        highlighted
          ? "border-indigo-400 ring-2 ring-indigo-500/60"
          : active
          ? "border-indigo-500/50 bg-indigo-500/5"
          : open
          ? "border-subtle/60"
          : "border-line"
      } ${active ? "" : "bg-canvas"}`}
    >
      <button
        type="button"
        onClick={onToggle}
        aria-expanded={open}
        aria-controls={panelId}
        className="w-full flex items-center gap-2.5 px-2.5 py-2 text-left rounded-lg hover:bg-surface-2/60 transition"
      >
        <span className="relative w-8 h-8 shrink-0 rounded-md overflow-hidden bg-surface-2 border border-line flex items-center justify-center">
          {thumb ? <img src={thumb} alt="" className="w-full h-full object-cover" /> : icon}
          {thumb && icon && (
            <span className="absolute bottom-0 right-0 p-0.5 rounded-tl bg-surface/90 [&>svg]:w-2.5 [&>svg]:h-2.5">{icon}</span>
          )}
        </span>
        <span className="flex-1 min-w-0">
          <span className="flex items-center gap-1.5 min-w-0">
            <span className="text-xs font-medium text-fg truncate">{snippet}</span>
          </span>
          <span className="mt-0.5 flex items-center gap-1.5 min-w-0 text-[11px] text-subtle">
            {badges}
            <span className="truncate">{meta}</span>
          </span>
        </span>
        <svg
          viewBox="0 0 20 20"
          fill="currentColor"
          aria-hidden="true"
          className={`w-4 h-4 shrink-0 text-subtle transition-transform ${open ? "rotate-180" : ""}`}
        >
          <path fillRule="evenodd" d="M5.23 7.21a.75.75 0 011.06.02L10 11.17l3.71-3.94a.75.75 0 111.08 1.04l-4.25 4.5a.75.75 0 01-1.08 0l-4.25-4.5a.75.75 0 01.02-1.06z" clipRule="evenodd" />
        </svg>
      </button>
      {open && (
        <div id={panelId} className="px-3 pb-3 pt-1 space-y-2.5 text-xs border-t border-line/70">
          {children}
        </div>
      )}
    </div>
  );
}

/** A small status or flag pill for a row. */
export function RowBadge({ className = "", title, children }) {
  return (
    <span title={title} className={`shrink-0 px-1.5 py-px rounded border text-[10px] font-semibold ${className}`}>
      {children}
    </span>
  );
}

/** "See 4 more" / "Show less" under a short list. */
export function SeeMore({ hidden, expanded, onToggle }) {
  if (!hidden && !expanded) return null;
  return (
    <button type="button" onClick={onToggle} className="w-full py-1.5 rounded-md text-[11px] font-semibold text-accent-fg hover:bg-surface-2 transition">
      {expanded ? "Show less" : `See ${hidden} more`}
    </button>
  );
}
