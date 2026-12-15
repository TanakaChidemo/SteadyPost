"use client";

import React, { useState, useRef, useEffect } from "react";
import { useAppStore } from "../lib/store";
import { GearIcon, PlusIcon, StoreIcon } from "./Icons";

export function WorkspaceSelector() {
  const {
    user,
    workspaces,
    currentWorkspace,
    switchWorkspace,
    fetchWorkspaces,
    setBusinessProfileOpen,
    openOnboarding,
  } = useAppStore();

  const [isOpen, setIsOpen] = useState(false);
  const dropdownRef = useRef(null);

  // Close dropdown on outside click
  useEffect(() => {
    function handleClickOutside(e) {
      if (dropdownRef.current && !dropdownRef.current.contains(e.target)) {
        setIsOpen(false);
      }
    }
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, []);

  if (!user) return null;

  const currentId = currentWorkspace?.id || currentWorkspace?._id;
  const currentRole = currentWorkspace?.role || "owner";
  // Businesses the user owns, and other people's businesses they help with.
  const businesses = workspaces.filter((ws) => ws.role === "owner");
  const teams = workspaces.filter((ws) => ws.role !== "owner");

  function select(wsId) {
    if (wsId !== currentId) switchWorkspace(wsId);
    setIsOpen(false);
  }

  function openSettings() {
    setIsOpen(false);
    setBusinessProfileOpen(true);
  }

  return (
    <div className="relative" ref={dropdownRef}>
      {/* Active Workspace / Profile Trigger Button */}
      <button
        onClick={() => {
          if (!isOpen) fetchWorkspaces();
          setIsOpen(!isOpen);
        }}
        className="flex items-center gap-2 px-2.5 py-1.5 rounded-lg bg-surface-2 border border-line hover:border-subtle text-xs text-fg transition group"
      >
        <div className="w-6 h-6 rounded-md bg-accent-soft border border-accent/25 flex items-center justify-center text-accent-fg">
          <StoreIcon className="w-3.5 h-3.5" />
        </div>
        <div className="text-left max-w-[130px] sm:max-w-[180px] truncate">
          <div className="font-semibold truncate text-fg">
            {currentWorkspace?.name || "Select Profile"}
          </div>
          {currentWorkspace?.businessType && (
            <div className="text-[10px] text-subtle truncate -mt-0.5">
              {currentWorkspace.businessType}
            </div>
          )}
        </div>
        {currentRole !== "owner" && (
          <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded-md bg-surface border border-line text-muted capitalize ml-0.5">
            {currentRole}
          </span>
        )}
        <svg
          className={`w-3.5 h-3.5 text-subtle transition-transform ${isOpen ? "rotate-180" : ""}`}
          fill="none"
          viewBox="0 0 24 24"
          stroke="currentColor"
        >
          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" />
        </svg>
      </button>

      {/* Dropdown Menu */}
      {isOpen && (
        <div className="absolute left-0 mt-2 w-80 rounded-xl bg-surface border border-line shadow-2xl shadow-black/20 p-2 z-50 animate-in fade-in zoom-in-95 duration-100">
          <div className="max-h-80 overflow-y-auto py-1 space-y-3">
            {businesses.length > 0 && (
              <Section title="My Businesses">
                {businesses.map((ws) => (
                  <WorkspaceRow
                    key={ws.id || ws._id}
                    ws={ws}
                    detail={ws.businessType}
                    isActive={(ws.id || ws._id) === currentId}
                    onSelect={select}
                    onSettings={openSettings}
                  />
                ))}
              </Section>
            )}
            {teams.length > 0 && (
              <Section title="My Teams">
                {teams.map((ws) => (
                  <WorkspaceRow
                    key={ws.id || ws._id}
                    ws={ws}
                    detail={[ws.ownerName && `${ws.ownerName}'s`, capitalise(ws.role)].filter(Boolean).join(" · ")}
                    isActive={(ws.id || ws._id) === currentId}
                    onSelect={select}
                    onSettings={openSettings}
                  />
                ))}
              </Section>
            )}
          </div>

          {/* Action Row: Create New Business Profile */}
          <div className="pt-2 mt-1 border-t border-line">
            <button
              onClick={() => {
                setIsOpen(false);
                openOnboarding("create");
              }}
              className="w-full flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg bg-accent-soft hover:bg-accent/20 border border-accent/25 text-accent-fg text-xs font-semibold transition"
            >
              <PlusIcon className="w-3.5 h-3.5" />
              <span>New business</span>
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

const capitalise = (word = "") => word.charAt(0).toUpperCase() + word.slice(1);

function Section({ title, children }) {
  return (
    <div>
      <p className="px-2.5 pb-1 text-[11px] font-semibold text-subtle uppercase tracking-wider">{title}</p>
      <div className="space-y-1">{children}</div>
    </div>
  );
}

/** One business in the menu. The gear shows on the active one, if the user may edit its settings. */
function WorkspaceRow({ ws, detail, isActive, onSelect, onSettings }) {
  const wsId = ws.id || ws._id;
  const canEdit = (ws.permissions || []).includes("profile.update");

  return (
    <div
      className={`flex items-center rounded-lg text-xs transition ${
        isActive ? "bg-accent-soft text-accent-fg border border-accent/25" : "text-muted hover:bg-surface-2 border border-transparent"
      }`}
    >
      <button
        onClick={() => onSelect(wsId)}
        className="flex-1 min-w-0 flex items-center justify-between pl-2.5 pr-1 py-2 text-left"
      >
        <div className="min-w-0">
          <div className="font-medium truncate text-fg">{ws.name || "Untitled business"}</div>
          {detail && <div className="text-[10px] text-subtle truncate">{detail}</div>}
        </div>
        <span
          className={`flex items-center gap-1 text-[10px] font-medium shrink-0 ml-2 ${
            isActive ? "text-emerald-600 dark:text-emerald-300" : "text-subtle"
          }`}
        >
          <span className={`w-2 h-2 rounded-full ${isActive ? "bg-emerald-500" : "bg-line"}`} />
          {isActive ? "Active" : "Inactive"}
        </span>
      </button>
      {isActive && canEdit ? (
        <button
          type="button"
          onClick={onSettings}
          title={`${ws.name || "Business"} settings`}
          aria-label={`${ws.name || "Business"} settings`}
          className="shrink-0 p-2 mr-1 rounded-md text-subtle hover:text-fg hover:bg-surface-2 transition"
        >
          <GearIcon className="w-3.5 h-3.5" />
        </button>
      ) : (
        // Same width as the gear, so the statuses line up.
        <span className="shrink-0 w-[30px] mr-1" aria-hidden="true" />
      )}
    </div>
  );
}
