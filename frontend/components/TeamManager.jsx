"use client";

import React, { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { useAppStore } from "../lib/store";
import { api, setActiveWorkspaceId } from "../lib/apiClient";
import { ROLE_INFO, TEAM_ROLES, can } from "../lib/roles";
import { inputClass } from "./ProfileFields";
import { SignInPrompt } from "./SignInPrompt";

const errorText = (err, fallback) => err?.response?.data?.error || fallback;

/** The people on the current business, and (for the owner) invite links. */
export function TeamManager() {
  const { authReady, user, currentWorkspace, workspaces, fetchWorkspaces, addToast } = useAppStore();
  const [team, setTeam] = useState(null);
  const workspaceId = currentWorkspace?.id || currentWorkspace?._id;
  const manages = can(currentWorkspace, "members.manage");
  const businessName = currentWorkspace?.name || "this business";
  const ownsSeveral = workspaces.filter((ws) => ws.role === "owner").length > 1;

  const load = useCallback(() => {
    if (!workspaceId) return;
    api.workspaces
      .team()
      .then(setTeam)
      .catch((err) => addToast("error", errorText(err, "Couldn't load the team")));
  }, [workspaceId, addToast]);

  useEffect(() => {
    setTeam(null);
    if (authReady && user) load();
  }, [authReady, user, load]);

  if (!authReady) return <div className="py-12 text-center text-xs text-subtle animate-pulse">Loading team...</div>;
  if (!user) {
    return <SignInPrompt title="Sign in to see your team">Your team belongs to a business on SteadyPost.</SignInPrompt>;
  }

  const memberCount = team?.members.length ?? 0;

  return (
    <div className="space-y-4">
      <header className="min-w-0">
        {currentWorkspace?.name && <p className="text-xs font-medium text-subtle">{currentWorkspace.name}</p>}
        <h1 className="mt-0.5 text-2xl font-bold text-fg tracking-tight">Team</h1>
        <p className="mt-1 text-sm text-muted">
          {manages
            ? `The people who help run ${businessName}, and links to invite more.`
            : `The people who help run ${businessName}.`}
          {ownsSeveral && " Switch business from the menu at the top to see another team."}
        </p>
      </header>

      {!team ? (
        <div className="py-8 text-center text-xs text-subtle animate-pulse">Loading team...</div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
          <section className={`${manages ? "lg:col-span-7" : "lg:col-span-8"} rounded-2xl bg-surface border border-line min-w-0`}>
            <div className="px-4 pt-4 pb-3">
              <h2 className="text-sm font-semibold text-fg">
                People <span className="text-subtle font-medium">{memberCount}</span>
              </h2>
              <p className="text-xs text-subtle mt-0.5">Everyone who can open this business.</p>
            </div>
            <ul className="divide-y divide-line border-t border-line">
              {team.members.map((member) => (
                <MemberRow key={member.id} member={member} manages={manages} onChanged={load} />
              ))}
            </ul>

            {currentWorkspace?.role !== "owner" && (
              <LeaveTeam
                workspaceName={currentWorkspace?.name}
                onLeft={async (next) => {
                  setActiveWorkspaceId(next);
                  await fetchWorkspaces();
                  addToast("success", `You left ${currentWorkspace?.name}`);
                }}
              />
            )}
          </section>

          {manages && (
            <div className="lg:col-span-5 min-w-0">
              <InviteBox businessName={businessName} invitations={team.invitations} onChanged={load} />
            </div>
          )}
        </div>
      )}
    </div>
  );
}

/** Two letters for a person's avatar. */
function initialsFor(member) {
  const source = (member.name || member.email || "?").trim();
  const words = source.split(/[\s@._-]+/).filter(Boolean);
  return ((words[0]?.[0] || "?") + (words[1]?.[0] || "")).toUpperCase();
}

const ROLE_BADGE = {
  owner: "bg-indigo-500/10 text-indigo-700 dark:text-indigo-300 border-indigo-500/30",
  editor: "bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border-emerald-500/30",
  viewer: "bg-surface-2 text-muted border-line",
};

function MemberRow({ member, manages, onChanged }) {
  const addToast = useAppStore((s) => s.addToast);
  const [confirming, setConfirming] = useState(false);
  const editable = manages && member.role !== "owner";

  async function changeRole(role) {
    try {
      await api.workspaces.changeRole(member.id, role);
      onChanged();
    } catch (err) {
      addToast("error", errorText(err, "Couldn't change their role"));
    }
  }

  async function remove() {
    try {
      await api.workspaces.removeMember(member.id);
      addToast("success", `Removed ${member.name || member.email}`);
      onChanged();
    } catch (err) {
      addToast("error", errorText(err, "Couldn't remove them"));
    }
  }

  return (
    <li className="flex flex-wrap items-center gap-x-3 gap-y-2 px-4 py-3">
      <span
        className="w-9 h-9 shrink-0 rounded-full gradient-brand text-white text-xs font-semibold flex items-center justify-center"
        aria-hidden="true"
      >
        {initialsFor(member)}
      </span>
      <div className="flex-1 min-w-0 basis-40">
        <div className="text-sm font-medium text-fg truncate">
          {member.name || member.email}
          {member.isYou && <span className="text-subtle font-normal"> (you)</span>}
        </div>
        {member.name && <div className="text-xs text-subtle truncate">{member.email}</div>}
      </div>

      {editable ? (
        <>
          <select
            value={member.role}
            onChange={(e) => changeRole(e.target.value)}
            aria-label={`Role for ${member.name || member.email}`}
            className="ml-12 sm:ml-0 px-2 py-1.5 rounded-md bg-canvas border border-line text-xs text-fg"
          >
            {TEAM_ROLES.map((role) => (
              <option key={role} value={role}>
                {ROLE_INFO[role].label}
              </option>
            ))}
          </select>
          <button
            type="button"
            onClick={() => (confirming ? remove() : setConfirming(true))}
            onBlur={() => setConfirming(false)}
            className={`text-xs px-2 py-1.5 rounded-md transition ${
              confirming ? "bg-red-600 text-white" : "text-muted hover:text-red-600 dark:hover:text-red-300"
            }`}
          >
            {confirming ? "Remove?" : "Remove"}
          </button>
        </>
      ) : (
        <span className={`px-2 py-0.5 rounded-md border text-[11px] font-semibold ${ROLE_BADGE[member.role] || ROLE_BADGE.viewer}`}>
          {ROLE_INFO[member.role]?.label}
        </span>
      )}
    </li>
  );
}

function InviteBox({ businessName, invitations, onChanged }) {
  const addToast = useAppStore((s) => s.addToast);
  const [role, setRole] = useState("editor");
  const [label, setLabel] = useState("");
  const [link, setLink] = useState("");
  const [creating, setCreating] = useState(false);

  async function create(e) {
    e.preventDefault();
    try {
      setCreating(true);
      const { inviteLink } = await api.workspaces.createInvite(role, label.trim() || undefined);
      setLink(`${window.location.origin}${inviteLink}`);
      setLabel("");
      onChanged();
    } catch (err) {
      addToast("error", errorText(err, "Couldn't create the link"));
    } finally {
      setCreating(false);
    }
  }

  async function copy() {
    try {
      await navigator.clipboard.writeText(link);
      addToast("success", "Link copied");
    } catch {
      addToast("info", "Select the link and copy it");
    }
  }

  async function cancel(id) {
    try {
      await api.workspaces.cancelInvite(id);
      onChanged();
    } catch (err) {
      addToast("error", errorText(err, "Couldn't cancel the link"));
    }
  }

  return (
    <section className="p-4 rounded-2xl bg-surface border border-line space-y-4">
      <div>
        <h2 className="text-sm font-semibold text-fg">Invite someone</h2>
        <p className="text-xs text-subtle mt-0.5">Make a link that adds one person to {businessName}.</p>
      </div>
      <form onSubmit={create} className="space-y-3">
        <fieldset>
          <legend className="text-xs font-medium text-muted mb-1.5">What they can do</legend>
          <div className="grid gap-2">
            {TEAM_ROLES.map((r) => (
              <label
                key={r}
                className={`flex items-start gap-2.5 p-2.5 rounded-lg border cursor-pointer transition ${
                  role === r ? "border-indigo-500/60 bg-accent-soft" : "border-line bg-canvas hover:border-subtle"
                }`}
              >
                <input
                  type="radio"
                  name="invite-role"
                  value={r}
                  checked={role === r}
                  onChange={() => setRole(r)}
                  className="mt-0.5 accent-indigo-600"
                />
                <span className="min-w-0">
                  <span className="block text-xs font-semibold text-fg">{ROLE_INFO[r].label}</span>
                  <span className="block text-xs text-muted">{ROLE_INFO[r].blurb}</span>
                </span>
              </label>
            ))}
          </div>
        </fieldset>
        <div>
          <label htmlFor="invite-label" className="block text-xs font-medium text-muted mb-1.5">
            Who it&apos;s for <span className="text-subtle font-normal">(optional, so you can tell links apart)</span>
          </label>
          <input
            id="invite-label"
            value={label}
            onChange={(e) => setLabel(e.target.value)}
            maxLength={80}
            placeholder="e.g. Sam at the front desk"
            className={inputClass}
          />
        </div>
        <button
          type="submit"
          disabled={creating}
          className="w-full px-4 py-2.5 rounded-lg gradient-brand text-xs font-semibold text-white disabled:opacity-50"
        >
          {creating ? "Creating…" : "Create invite link"}
        </button>
      </form>

      {link && (
        <div className="rounded-lg border border-emerald-500/30 bg-emerald-500/5 p-3 space-y-2">
          <div className="flex gap-2 min-w-0">
            <input readOnly value={link} onFocus={(e) => e.target.select()} className={`${inputClass} flex-1`} aria-label="Invite link" />
            <button type="button" onClick={copy} className="px-3 py-2 rounded-lg border border-line text-xs text-fg hover:bg-surface-2">
              Copy
            </button>
          </div>
          <p className="text-[11px] text-muted">
            This link adds one person to {businessName} only. Your other businesses aren&apos;t shared.
          </p>
          <p className="text-[11px] text-muted">
            Send it however you like. It works once, for 7 days, and you won&apos;t see it again after leaving this page.
          </p>
        </div>
      )}

      {invitations.length > 0 && (
        <div className="pt-3 border-t border-line">
        <h3 className="text-xs font-medium text-muted mb-1.5">Links not used yet</h3>
        <ul className="space-y-1.5">
          {invitations.map((inv) => (
            <li key={inv.id} className="flex items-center gap-3 text-xs text-muted">
              <span className="flex-1 min-w-0">
                <span className="font-medium text-fg">{inv.label || "Invite link"}</span> · {ROLE_INFO[inv.role]?.label} · until{" "}
                {new Date(inv.expiresAt).toLocaleDateString(undefined, { day: "numeric", month: "short" })}
              </span>
              <button type="button" onClick={() => cancel(inv.id)} className="shrink-0 font-medium hover:text-red-600 dark:hover:text-red-300">
                Cancel
              </button>
            </li>
          ))}
        </ul>
        </div>
      )}
    </section>
  );
}

function LeaveTeam({ workspaceName, onLeft }) {
  const router = useRouter();
  const addToast = useAppStore((s) => s.addToast);
  const [confirming, setConfirming] = useState(false);

  async function leave() {
    try {
      const { activeWorkspaceId } = await api.workspaces.leave();
      await onLeft(activeWorkspaceId);
      router.push("/dashboard");
    } catch (err) {
      addToast("error", errorText(err, "Couldn't leave the team"));
    }
  }

  return (
    <div className="px-4 py-3 border-t border-line">
      <button
        type="button"
        onClick={() => (confirming ? leave() : setConfirming(true))}
        onBlur={() => setConfirming(false)}
        className={`text-xs px-3 py-2 rounded-lg transition ${
          confirming ? "bg-red-600 text-white" : "border border-line text-muted hover:text-red-600 dark:hover:text-red-300"
        }`}
      >
        {confirming ? `Leave ${workspaceName}?` : "Leave this team"}
      </button>
    </div>
  );
}
