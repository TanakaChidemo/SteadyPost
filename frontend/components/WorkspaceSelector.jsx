"use client";

import React, { useState, useRef, useEffect } from "react";
import { useAppStore } from "../lib/store";
import { CheckIcon, GearIcon, PlusIcon } from "./Icons";
import { ConnectedPlatforms } from "./ConnectedPlatforms";
import { BusinessAvatar } from "./BusinessAvatar";

export function WorkspaceSelector() {
  const {
    user,
    workspaces,
    currentWorkspace,
    switchWorkspace,
    fetchWorkspaces,
    setBusinessProfileOpen,
    openOnboarding,
    socialAccounts,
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

  // The open business's pages come from its live account list, so a page
  // connected a moment ago shows straight away; the others' from the business list.
  const accountsFor = (ws) => ((ws.id || ws._id) === currentId ? socialAccounts : ws.connectedAccounts);
  // A long list scrolls; a short one doesn't, so the page lists on hover aren't cut off.
  const listScrolls = workspaces.length > 6;

  function select(wsId) {
    if (wsId !== currentId) switchWorkspace(wsId);
    setIsOpen(false);
  }

  function openSettings() {
    setIsOpen(false);
    setBusinessProfileOpen(true);
  }

  return (
    <div className="relative flex items-center gap-3 min-w-0" ref={dropdownRef}>
      {/* The open business: logo (or placeholder) and name on one line. */}
      <button
        onClick={() => {
          if (!isOpen) fetchWorkspaces();
          setIsOpen(!isOpen);
        }}
        aria-haspopup="menu"
        aria-expanded={isOpen}
        className="flex items-center gap-2 h-9 min-w-0 max-w-full pl-1.5 pr-2.5 rounded-lg bg-surface-2 border border-line hover:border-subtle text-sm text-fg transition"
      >
        <BusinessAvatar business={currentWorkspace} />
        <span className="min-w-0 font-semibold truncate max-w-[14rem]">
          {currentWorkspace?.name || "Select business"}
        </span>
        {currentRole !== "owner" && (
          <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded-md bg-surface border border-line text-muted capitalize">
            {currentRole}
          </span>
        )}
        <svg
          className={`w-3.5 h-3.5 shrink-0 text-subtle transition-transform ${isOpen ? "rotate-180" : ""}`}
          fill="none"
          viewBox="0 0 24 24"
          stroke="currentColor"
          aria-hidden="true"
        >
          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" />
        </svg>
      </button>

      {/* Its connected platforms, outside the button so each can be hovered. */}
      <ConnectedPlatforms accounts={socialAccounts} className="hidden sm:flex" />

      {/* Dropdown Menu */}
      {isOpen && (
        <div className="fixed inset-x-3 top-[4.25rem] sm:absolute sm:inset-x-auto sm:left-0 sm:top-full sm:mt-2 sm:w-[22rem] rounded-xl bg-surface border border-line shadow-2xl shadow-black/20 p-2 z-50 animate-fade-in">
          <div className={`py-1 space-y-3 ${listScrolls ? "max-h-80 overflow-y-auto" : ""}`}>
            {businesses.length > 0 && (
              <Section title="Your businesses">
                {businesses.map((ws) => (
                  <WorkspaceRow
                    key={ws.id || ws._id}
                    ws={ws}
                    isActive={(ws.id || ws._id) === currentId}
                    accounts={accountsFor(ws)}
                    onSelect={select}
                    onSettings={openSettings}
                  />
                ))}
              </Section>
            )}
            {teams.length > 0 && (
              <Section title="Businesses you help with">
                {teams.map((ws) => (
                  <WorkspaceRow
                    key={ws.id || ws._id}
                    ws={ws}
                    detail={[ws.ownerName && `${ws.ownerName}'s`, capitalise(ws.role)].filter(Boolean).join(" · ")}
                    isActive={(ws.id || ws._id) === currentId}
                    accounts={accountsFor(ws)}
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
      <p className="px-2.5 pb-1 text-xs font-medium text-subtle">{title}</p>
      <div className="space-y-1">{children}</div>
    </div>
  );
}

/**
 * One business in the menu: logo, name, its connected platforms, and a tick
 * on the open one. The gear shows on the open one, if the user may edit its settings.
 * `detail` is only for teams (whose business, and the user's role).
 */
function WorkspaceRow({ ws, detail, isActive, accounts, onSelect, onSettings }) {
  const wsId = ws.id || ws._id;
  const canEdit = (ws.permissions || []).includes("profile.update");

  return (
    <div
      className={`flex items-center gap-2 rounded-lg text-xs transition border ${
        isActive ? "bg-accent-soft border-accent/25" : "border-transparent hover:bg-surface-2"
      }`}
    >
      <button
        onClick={() => onSelect(wsId)}
        aria-current={isActive ? "true" : undefined}
        className="flex-1 min-w-0 flex items-center gap-2 pl-2 py-2 text-left"
      >
        <BusinessAvatar business={ws} />
        <span className="min-w-0">
          <span className="block font-medium truncate text-fg">{ws.name || "Untitled business"}</span>
          {detail && <span className="block text-[10px] text-subtle truncate">{detail}</span>}
        </span>
        {isActive && (
          <>
            <CheckIcon className="w-3.5 h-3.5 shrink-0 text-accent-fg" />
            <span className="sr-only">Open now</span>
          </>
        )}
      </button>
      <ConnectedPlatforms accounts={accounts} size="sm" emptyText="No channels" className="shrink-0" />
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
        // Same width as the gear, so the platforms line up.
        <span className="shrink-0 w-[30px] mr-1" aria-hidden="true" />
      )}
    </div>
  );
}
