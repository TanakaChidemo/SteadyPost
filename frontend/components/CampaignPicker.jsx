"use client";

import React, { useEffect, useRef, useState } from "react";
import { CheckIcon, PlusIcon, CalendarIcon } from "./Icons";

const STATUS_WORDS = { planning: "Planning", active: "Active", paused: "Paused", completed: "Completed" };

/**
 * Which campaign a post belongs to: one of the business's campaigns, a new one
 * named here, or none. `onCreate(name)` creates a campaign and resolves to it.
 */
export function CampaignPicker({ campaigns = [], value = null, onChange, onCreate, canCreate = false, disabled = false }) {
  const [open, setOpen] = useState(false);
  const [naming, setNaming] = useState(false);
  const [name, setName] = useState("");
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState("");
  const boxRef = useRef(null);
  const selected = campaigns.find((c) => c.id === value) || null;

  useEffect(() => {
    if (!open) return undefined;
    const onDown = (e) => {
      if (!boxRef.current?.contains(e.target)) close();
    };
    const onKey = (e) => e.key === "Escape" && close();
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  function close() {
    setOpen(false);
    setNaming(false);
    setName("");
    setError("");
  }

  function pick(id) {
    onChange?.(id);
    close();
  }

  async function create(e) {
    e.preventDefault();
    const trimmed = name.trim();
    if (!trimmed) return setError("Give the campaign a name");
    if (campaigns.some((c) => c.name.trim().toLowerCase() === trimmed.toLowerCase())) {
      return setError("There's already a campaign with that name");
    }
    setCreating(true);
    setError("");
    try {
      const campaign = await onCreate(trimmed);
      if (campaign?.id) pick(campaign.id);
    } catch (err) {
      setError(err.response?.data?.error || err.message || "Couldn't create the campaign");
    } finally {
      setCreating(false);
    }
  }

  const row = "w-full flex items-center gap-2 px-3 py-2 text-left text-xs rounded-md transition";

  return (
    <div ref={boxRef} className="relative">
      <button
        type="button"
        onClick={() => (open ? close() : setOpen(true))}
        disabled={disabled}
        aria-haspopup="listbox"
        aria-expanded={open}
        className="w-full flex items-center gap-2 px-3.5 py-2 rounded-md bg-canvas border border-line text-sm text-left hover:border-subtle focus:outline-none focus:border-indigo-500 disabled:opacity-60"
      >
        <CalendarIcon className="w-4 h-4 text-subtle shrink-0" />
        <span className={`flex-1 truncate ${selected ? "font-semibold text-fg" : "text-muted"}`}>
          {selected ? selected.name : "No campaign"}
        </span>
        <svg viewBox="0 0 20 20" fill="currentColor" className={`w-4 h-4 text-subtle transition ${open ? "rotate-180" : ""}`} aria-hidden="true">
          <path fillRule="evenodd" d="M5.23 7.21a.75.75 0 011.06.02L10 11.17l3.71-3.94a.75.75 0 111.08 1.04l-4.25 4.5a.75.75 0 01-1.08 0l-4.25-4.5a.75.75 0 01.02-1.06z" clipRule="evenodd" />
        </svg>
      </button>

      {open && (
        <div className="absolute z-30 mt-1 w-full rounded-lg bg-surface border border-line shadow-xl shadow-black/20 p-1.5">
          <div role="listbox" aria-label="Campaign" className="max-h-56 overflow-y-auto">
            <button type="button" role="option" aria-selected={!value} onClick={() => pick(null)} className={`${row} ${!value ? "bg-surface-2" : "hover:bg-surface-2"}`}>
              <span className="flex-1">
                <span className="block font-semibold text-fg">No campaign</span>
                <span className="block text-[11px] text-subtle">Post on its own, without a name</span>
              </span>
              {!value && <CheckIcon className="w-3.5 h-3.5 text-accent-fg" />}
            </button>
            {campaigns.length > 0 && (
              <p className="px-3 pt-2 pb-1 text-[10px] font-semibold uppercase tracking-wider text-subtle">Your campaigns</p>
            )}
            {campaigns.map((c) => (
              <button
                key={c.id}
                type="button"
                role="option"
                aria-selected={value === c.id}
                onClick={() => pick(c.id)}
                className={`${row} ${value === c.id ? "bg-surface-2" : "hover:bg-surface-2"}`}
              >
                <span className="flex-1 min-w-0 truncate font-medium text-fg">{c.name}</span>
                {STATUS_WORDS[c.status] && <span className="text-[10px] text-subtle shrink-0">{STATUS_WORDS[c.status]}</span>}
                {value === c.id && <CheckIcon className="w-3.5 h-3.5 text-accent-fg shrink-0" />}
              </button>
            ))}
          </div>

          {canCreate && (
            <div className="mt-1 pt-1.5 border-t border-line">
              {naming ? (
                <form onSubmit={create} className="p-1.5 space-y-1.5">
                  <div className="flex items-center gap-1.5">
                    <input
                      autoFocus
                      type="text"
                      maxLength={160}
                      value={name}
                      onChange={(e) => {
                        setName(e.target.value);
                        setError("");
                      }}
                      placeholder="e.g. Christmas specials"
                      aria-label="New campaign name"
                      className="flex-1 min-w-0 px-2.5 py-1.5 rounded-md bg-canvas border border-line text-xs text-fg placeholder:text-subtle focus:outline-none focus:border-indigo-500"
                    />
                    <button
                      type="submit"
                      disabled={creating}
                      className="px-3 py-1.5 rounded-md gradient-brand text-white text-xs font-semibold disabled:opacity-60"
                    >
                      {creating ? "Creating…" : "Create"}
                    </button>
                  </div>
                  {error && <p className="text-[11px] text-rose-700 dark:text-rose-300">{error}</p>}
                </form>
              ) : (
                <button type="button" onClick={() => setNaming(true)} className={`${row} text-accent-fg font-semibold hover:bg-surface-2`}>
                  <PlusIcon className="w-3.5 h-3.5" />
                  <span>New campaign…</span>
                </button>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
