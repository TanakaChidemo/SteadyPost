"use client";

import React, { useCallback, useEffect, useState } from "react";
import { useSearchParams, useRouter } from "next/navigation";
import { useAppStore } from "../lib/store";
import { api } from "../lib/apiClient";
import { can } from "../lib/roles";
import { SignInPrompt } from "./SignInPrompt";
import {
  CONTACT_METHOD_LABELS,
  INQUIRY_STATUSES,
  INQUIRY_TYPES,
  buildContactHref,
  formatConversionRate,
  formatCurrencyValue,
} from "../lib/inquiries";
import {
  ArrowUpRightIcon,
  CheckIcon,
  InboxIcon,
  LinkIcon,
  PhoneIcon,
  RefreshIcon,
  TelegramIcon,
  TrashIcon,
} from "./Icons";

const STATUS_BADGE = {
  new: "bg-amber-500/10 text-amber-700 dark:text-amber-300 border-amber-500/30",
  contacted: "bg-accent-soft text-accent-fg border-accent/30",
  converted: "bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border-emerald-500/30",
};

export function InquiriesManager() {
  const { user, authReady, token, currentWorkspace, addToast } = useAppStore();
  const searchParams = useSearchParams();
  const router = useRouter();

  const postIdFilter = searchParams?.get("postId") || "";
  const canRead = can(currentWorkspace, "inquiry.read");
  const canManage = can(currentWorkspace, "inquiry.manage");
  const canDelete = can(currentWorkspace, "inquiry.delete");

  const [summary, setSummary] = useState(null);
  const [items, setItems] = useState([]);
  const [loading, setLoading] = useState(false);

  const [statusFilter, setStatusFilter] = useState("all");
  const [typeFilter, setTypeFilter] = useState("all");
  const [search, setSearch] = useState("");
  const [selectedId, setSelectedId] = useState(null);

  // Follow-up edit state for selected inquiry
  const [editStatus, setEditStatus] = useState("new");
  const [editType, setEditType] = useState("inquiry");
  const [editValue, setEditValue] = useState("");
  const [editNotes, setEditNotes] = useState("");
  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState(false);

  const loadData = useCallback(async () => {
    if (!authReady || !user || !canRead) return;
    setLoading(true);
    try {
      const params = {};
      if (statusFilter !== "all") params.status = statusFilter;
      if (typeFilter !== "all") params.type = typeFilter;
      if (postIdFilter) params.postId = postIdFilter;
      if (search.trim()) params.search = search.trim();

      const [sumData, listData] = await Promise.all([
        api.inquiries.summary(),
        api.inquiries.list(params),
      ]);
      setSummary(sumData);
      const nextItems = listData.items || [];
      setItems(nextItems);
      setSelectedId((prev) => (nextItems.some((i) => i.id === prev) ? prev : nextItems[0]?.id || null));
    } catch (err) {
      addToast("error", err.response?.data?.error || "Could not load inquiries");
    } finally {
      setLoading(false);
    }
  }, [authReady, user, canRead, statusFilter, typeFilter, postIdFilter, search, addToast]);

  useEffect(() => {
    if (authReady && user && canRead) loadData();
  }, [authReady, user, canRead, token, currentWorkspace, loadData]);

  const selected = items.find((i) => i.id === selectedId) || null;

  useEffect(() => {
    if (!selected) return;
    setEditStatus(selected.status || "new");
    setEditType(selected.type || "inquiry");
    setEditValue(selected.value !== null && selected.value !== undefined ? String(selected.value) : "");
    setEditNotes(selected.notes || "");
  }, [selected]);

  if (authReady && !user) {
    return (
      <SignInPrompt
        title="Inquiries & Post Conversions"
        description="Sign in to track clicks, inquiries, orders, and Telegram leads captured from your posts."
      />
    );
  }

  if (authReady && user && currentWorkspace && !canRead) {
    return (
      <div className="max-w-lg mx-auto my-12 p-6 rounded-2xl bg-surface border border-line text-center space-y-2">
        <div className="w-10 h-10 mx-auto rounded-full bg-surface-2 border border-line flex items-center justify-center text-subtle">
          <InboxIcon className="w-5 h-5" />
        </div>
        <h1 className="text-base font-bold text-fg">Inquiries are restricted to owners and editors</h1>
        <p className="text-xs text-muted">
          Customer inquiries contain personal contact details (email, phone, and Telegram handles), so viewers don&apos;t have access. Ask the workspace owner for editor access if you manage leads.
        </p>
      </div>
    );
  }

  async function handleSaveFollowUp(e) {
    e.preventDefault();
    if (!selected || !canManage) return;
    setSaving(true);
    try {
      const updated = await api.inquiries.update(selected.id, {
        status: editStatus,
        type: editType,
        value: editValue.trim() === "" ? null : Number(editValue),
        notes: editNotes,
      });
      setItems((prev) => prev.map((i) => (i.id === updated.id ? updated : i)));
      const nextSummary = await api.inquiries.summary().catch(() => null);
      if (nextSummary) setSummary(nextSummary);
      addToast("success", "Inquiry updated");
    } catch (err) {
      addToast("error", err.response?.data?.error || "Could not save changes");
    } finally {
      setSaving(false);
    }
  }

  async function handleDelete() {
    if (!selected || !canDelete) return;
    setDeleting(true);
    try {
      await api.inquiries.delete(selected.id);
      addToast("success", "Inquiry deleted");
      await loadData();
    } catch (err) {
      addToast("error", err.response?.data?.error || "Could not delete inquiry");
    } finally {
      setDeleting(false);
    }
  }

  const kpis = [
    {
      label: "New leads",
      value: summary ? summary.byStatus?.new ?? 0 : "–",
      hint: summary ? `${summary.total ?? 0} total captured` : "",
    },
    {
      label: "Smart Link clicks",
      value: summary ? summary.totalClicks ?? 0 : "–",
      hint: summary ? `${summary.totalSmartLinks ?? 0} tracked posts` : "",
    },
    {
      label: "Conversion rate",
      value: summary ? formatConversionRate(summary.totalConversions, summary.totalClicks) : "–",
      hint: summary
        ? `${summary.totalFormSubmissions ?? 0} forms · ${summary.totalActionClicks ?? 0} Telegram/call`
        : "",
    },
    {
      label: "Converted value",
      value: summary ? formatCurrencyValue(summary.totalConvertedValue || 0) : "–",
      hint: summary ? `${summary.byStatus?.converted ?? 0} converted` : "",
    },
  ];

  const contactHref = selected ? buildContactHref(selected.contactMethod, selected.contactValue) : null;

  return (
    <div className="space-y-6 animate-fade-in">
      {/* Header */}
      <header className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-fg tracking-tight">Inquiries &amp; Orders</h1>
          <p className="mt-1 text-sm text-muted">
            Real leads, order requests, and Telegram or phone conversions captured from your posts&apos; Smart Links.
          </p>
        </div>
        <button
          type="button"
          onClick={loadData}
          disabled={loading}
          className="self-start sm:self-auto px-3 py-2 rounded-lg bg-surface border border-line hover:border-accent/50 text-xs font-semibold text-fg flex items-center gap-1.5 transition disabled:opacity-60"
        >
          <RefreshIcon className={`w-3.5 h-3.5 ${loading ? "animate-spin" : ""}`} />
          <span>Refresh</span>
        </button>
      </header>

      {/* KPI cards */}
      <section className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        {kpis.map((kpi) => (
          <div key={kpi.label} className="p-4 rounded-2xl bg-surface border border-line">
            <p className="text-xs font-medium text-muted">{kpi.label}</p>
            <p className="mt-1.5 text-2xl font-bold text-fg tabular-nums">{kpi.value}</p>
            {kpi.hint && <p className="mt-0.5 text-[11px] text-subtle truncate">{kpi.hint}</p>}
          </div>
        ))}
      </section>

      {/* Top converting posts */}
      {summary?.topPosts?.length > 0 && (
        <section className="p-4 rounded-2xl bg-surface border border-line space-y-2.5">
          <div className="flex items-center justify-between">
            <h2 className="text-xs font-semibold uppercase tracking-wider text-subtle">Top-converting posts</h2>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5">
            {summary.topPosts.slice(0, 3).map((tp) => (
              <button
                key={tp.postId}
                type="button"
                onClick={() => router.push(`/dashboard/inquiries?postId=${encodeURIComponent(tp.postId)}`)}
                className="text-left p-3 rounded-xl bg-canvas border border-line hover:border-accent/50 transition space-y-1"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-fg truncate">{tp.title}</span>
                  <span className="text-[10px] uppercase font-mono text-subtle">{tp.channel}</span>
                </div>
                <div className="flex items-center gap-3 text-[11px] font-mono text-muted">
                  <span>{tp.clickCount} clicks</span>
                  <span className="text-emerald-700 dark:text-emerald-400 font-semibold">
                    {tp.totalConversions} leads
                  </span>
                </div>
              </button>
            ))}
          </div>
        </section>
      )}

      {/* Filter bar */}
      <section className="flex flex-wrap items-center gap-2.5">
        <div className="flex items-center gap-1 p-1 rounded-xl bg-surface border border-line">
          {[{ id: "all", label: "All" }, ...INQUIRY_STATUSES].map((st) => (
            <button
              key={st.id}
              type="button"
              onClick={() => setStatusFilter(st.id)}
              className={`px-3 py-1 rounded-lg text-xs font-semibold transition ${
                statusFilter === st.id ? "bg-indigo-600 text-white" : "text-muted hover:text-fg"
              }`}
            >
              {st.label}
            </button>
          ))}
        </div>

        <select
          aria-label="Filter by type"
          value={typeFilter}
          onChange={(e) => setTypeFilter(e.target.value)}
          className="px-3 py-1.5 rounded-xl bg-surface border border-line text-xs text-fg"
        >
          <option value="all">All types</option>
          {INQUIRY_TYPES.map((t) => (
            <option key={t.id} value={t.id}>
              {t.label}
            </option>
          ))}
        </select>

        <input
          type="search"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Search name, handle, or message…"
          className="flex-1 min-w-[12rem] px-3 py-1.5 rounded-xl bg-surface border border-line text-xs text-fg placeholder:text-subtle focus:outline-none focus:border-accent"
        />

        {postIdFilter && (
          <button
            type="button"
            onClick={() => router.push("/dashboard/inquiries")}
            className="px-2.5 py-1.5 rounded-lg bg-accent-soft border border-accent/30 text-xs font-semibold text-accent-fg hover:opacity-90"
          >
            Filtered to 1 post ✕
          </button>
        )}
      </section>

      {/* Main split panel */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        {/* Inquiry list */}
        <section className="lg:col-span-7 rounded-2xl bg-surface border border-line overflow-hidden">
          {loading && items.length === 0 ? (
            <div className="p-8 text-center text-xs text-subtle animate-pulse">Loading inquiries…</div>
          ) : items.length === 0 ? (
            <div className="p-10 text-center space-y-2">
              <div className="w-10 h-10 mx-auto rounded-full bg-surface-2 border border-line flex items-center justify-center text-subtle">
                <InboxIcon className="w-5 h-5" />
              </div>
              <p className="text-sm font-semibold text-fg">No inquiries yet</p>
              <p className="text-xs text-muted max-w-sm mx-auto">
                Share any post&apos;s Smart Link from Content Studio or publish a Google Business Profile post to start capturing inquiries, orders, and Telegram leads.
              </p>
            </div>
          ) : (
            <ul className="divide-y divide-line">
              {items.map((inq) => {
                const isSelected = inq.id === selected?.id;
                return (
                  <li key={inq.id}>
                    <button
                      type="button"
                      onClick={() => setSelectedId(inq.id)}
                      className={`w-full text-left px-4 py-3.5 transition flex items-start justify-between gap-3 ${
                        isSelected ? "bg-accent-soft/60" : "hover:bg-surface-2"
                      }`}
                    >
                      <div className="min-w-0 flex-1 space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-sm font-semibold text-fg truncate">
                            {inq.contactName || "Unnamed lead"}
                          </span>
                          <span className="px-1.5 py-0.5 rounded bg-surface-2 border border-line text-[10px] font-semibold uppercase text-muted">
                            {inq.type}
                          </span>
                          <span className="text-[11px] text-subtle">
                            {CONTACT_METHOD_LABELS[inq.contactMethod] || inq.contactMethod}
                          </span>
                        </div>
                        {inq.message && (
                          <p className="text-xs text-muted line-clamp-2">{inq.message}</p>
                        )}
                        <p className="text-[11px] text-subtle truncate">
                          From: <span className="text-fg">{inq.postTitle}</span>
                          {inq.postChannel ? ` · ${inq.postChannel}` : ""}
                          {" · "}
                          {new Date(inq.createdAt).toLocaleString()}
                        </p>
                      </div>
                      <div className="shrink-0 flex flex-col items-end gap-1.5">
                        <span
                          className={`px-2 py-0.5 rounded-full border text-[10px] font-semibold capitalize ${
                            STATUS_BADGE[inq.status] || STATUS_BADGE.new
                          }`}
                        >
                          {inq.status}
                        </span>
                        {inq.value !== null && inq.value !== undefined && (
                          <span className="text-xs font-mono font-semibold text-emerald-700 dark:text-emerald-400">
                            {formatCurrencyValue(inq.value)}
                          </span>
                        )}
                      </div>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </section>

        {/* Detail & CRM follow-up panel */}
        <section className="lg:col-span-5 rounded-2xl bg-surface border border-line p-5 space-y-4 self-start">
          {!selected ? (
            <div className="py-10 text-center text-xs text-subtle">
              Select an inquiry to inspect details and update its follow-up status.
            </div>
          ) : (
            <>
              <div className="flex items-start justify-between gap-2 pb-3 border-b border-line">
                <div className="min-w-0">
                  <h2 className="text-base font-bold text-fg truncate">
                    {selected.contactName || "Unnamed lead"}
                  </h2>
                  <p className="text-xs text-muted">
                    {CONTACT_METHOD_LABELS[selected.contactMethod] || selected.contactMethod}
                    {selected.contactValue ? ` · ${selected.contactValue}` : ""}
                  </p>
                </div>
                {contactHref && (
                  <a
                    href={contactHref}
                    target={selected.contactMethod === "telegram" ? "_blank" : undefined}
                    rel={selected.contactMethod === "telegram" ? "noopener noreferrer" : undefined}
                    className="shrink-0 px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-semibold flex items-center gap-1.5 transition"
                  >
                    {selected.contactMethod === "telegram" ? (
                      <TelegramIcon className="w-3.5 h-3.5" />
                    ) : selected.contactMethod === "phone" || selected.contactMethod === "call" ? (
                      <PhoneIcon className="w-3.5 h-3.5" />
                    ) : null}
                    <span>Reply</span>
                    <ArrowUpRightIcon className="w-3 h-3" />
                  </a>
                )}
              </div>

              {selected.message && (
                <div className="p-3.5 rounded-xl bg-canvas border border-line space-y-1">
                  <span className="text-[10px] font-semibold uppercase tracking-wider text-subtle">Message</span>
                  <p className="text-xs text-fg whitespace-pre-line leading-relaxed">{selected.message}</p>
                </div>
              )}

              <div className="flex items-center justify-between text-xs text-muted">
                <div className="flex items-center gap-1.5 min-w-0">
                  <LinkIcon className="w-3.5 h-3.5 text-accent-fg shrink-0" />
                  <span className="truncate">
                    Post: <strong className="text-fg">{selected.postTitle}</strong>
                  </span>
                </div>
                {selected.smartLinkUrl && (
                  <a
                    href={`${selected.smartLinkUrl}?preview=1`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="shrink-0 text-[11px] font-semibold text-accent-fg hover:underline"
                  >
                    Preview page ↗
                  </a>
                )}
              </div>

              <form onSubmit={handleSaveFollowUp} className="space-y-3 pt-2 border-t border-line">
                <div className="grid grid-cols-2 gap-2.5">
                  <div>
                    <label className="block text-[11px] font-medium text-muted mb-1">Status</label>
                    <select
                      disabled={!canManage}
                      value={editStatus}
                      onChange={(e) => setEditStatus(e.target.value)}
                      className="w-full px-3 py-2 rounded-lg bg-canvas border border-line text-xs text-fg disabled:opacity-60"
                    >
                      {INQUIRY_STATUSES.map((s) => (
                        <option key={s.id} value={s.id}>
                          {s.label}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-[11px] font-medium text-muted mb-1">Type</label>
                    <select
                      disabled={!canManage}
                      value={editType}
                      onChange={(e) => setEditType(e.target.value)}
                      className="w-full px-3 py-2 rounded-lg bg-canvas border border-line text-xs text-fg disabled:opacity-60"
                    >
                      {INQUIRY_TYPES.map((t) => (
                        <option key={t.id} value={t.id}>
                          {t.label}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                <div>
                  <label className="block text-[11px] font-medium text-muted mb-1">
                    Order / Deal Value (USD, optional)
                  </label>
                  <input
                    type="number"
                    min="0"
                    step="0.01"
                    disabled={!canManage}
                    value={editValue}
                    onChange={(e) => setEditValue(e.target.value)}
                    placeholder="e.g. 120"
                    className="w-full px-3 py-2 rounded-lg bg-canvas border border-line text-xs text-fg placeholder:text-subtle disabled:opacity-60"
                  />
                </div>

                <div>
                  <label className="block text-[11px] font-medium text-muted mb-1">Follow-up notes</label>
                  <textarea
                    rows={3}
                    maxLength={2000}
                    disabled={!canManage}
                    value={editNotes}
                    onChange={(e) => setEditNotes(e.target.value)}
                    placeholder="Add call notes, quote sent, or delivery date…"
                    className="w-full px-3 py-2 rounded-lg bg-canvas border border-line text-xs text-fg placeholder:text-subtle disabled:opacity-60 resize-none"
                  />
                </div>

                {canManage ? (
                  <div className="flex items-center justify-between pt-1">
                    {canDelete ? (
                      <button
                        type="button"
                        disabled={deleting}
                        onClick={handleDelete}
                        className="px-2.5 py-1.5 rounded-lg text-xs font-semibold text-rose-600 dark:text-rose-400 hover:bg-rose-500/10 flex items-center gap-1 transition disabled:opacity-60"
                      >
                        <TrashIcon className="w-3.5 h-3.5" />
                        <span>{deleting ? "Deleting…" : "Delete"}</span>
                      </button>
                    ) : (
                      <span />
                    )}
                    <button
                      type="submit"
                      disabled={saving}
                      className="px-4 py-2 rounded-lg gradient-brand text-white text-xs font-semibold shadow-sm hover:opacity-95 disabled:opacity-60 transition flex items-center gap-1.5"
                    >
                      <CheckIcon className="w-3.5 h-3.5" />
                      <span>{saving ? "Saving…" : "Save changes"}</span>
                    </button>
                  </div>
                ) : (
                  <p className="text-[11px] text-subtle">
                    Viewers have read-only access to inquiries. Ask the workspace owner for editor access to manage leads.
                  </p>
                )}
              </form>
            </>
          )}
        </section>
      </div>
    </div>
  );
}
