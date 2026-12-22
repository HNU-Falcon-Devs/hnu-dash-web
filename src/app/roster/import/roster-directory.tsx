"use client";

import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import Link from "next/link";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Icon } from "@/components/layout/icon";
import {
  normalizeRosterSearch,
  ROSTER_PAGE_SIZE,
  type InstitutionalStudentPage,
  type PopulationSummary,
  type RosterReadResult,
} from "@/lib/institutional-roster";
import { browseInstitutionalRoster } from "./actions";
import { RosterImportForm, type UnconfirmedImportRecord } from "./roster-import-form";

const UNCONFIRMED_EVENT = "dash-roster-import-unconfirmed";

function subscribeUnconfirmed(listener: () => void) {
  window.addEventListener("storage", listener);
  window.addEventListener(UNCONFIRMED_EVENT, listener);
  return () => {
    window.removeEventListener("storage", listener);
    window.removeEventListener(UNCONFIRMED_EVENT, listener);
  };
}

function unconfirmedKey(actor: string) {
  return `dash:roster:import:unconfirmed:${actor}`;
}

function readUnconfirmedRaw(actor: string): string | null {
  try {
    return window.sessionStorage.getItem(unconfirmedKey(actor));
  } catch {
    return null;
  }
}

function parseUnconfirmedRecord(raw: string | null, expectedActor: string): UnconfirmedImportRecord | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    if (
      parsed &&
      parsed.actor === expectedActor &&
      typeof parsed.batchSize === "number" &&
      Number.isInteger(parsed.batchSize) &&
      parsed.batchSize > 0 &&
      typeof parsed.recordedAt === "string" &&
      typeof parsed.message === "string"
    ) {
      // Intentionally ignore any legacy fileName field so user-supplied filenames are never retained or displayed.
      return {
        actor: parsed.actor,
        batchSize: parsed.batchSize,
        recordedAt: parsed.recordedAt,
        message: parsed.message,
      };
    }
    return null;
  } catch {
    return null;
  }
}

function writeUnconfirmedRecord(actor: string, record: UnconfirmedImportRecord | null) {
  try {
    if (record === null) {
      window.sessionStorage.removeItem(unconfirmedKey(actor));
    } else {
      // Persist only minimal non-identifying recovery metadata (never filenames or student data).
      const minimal: UnconfirmedImportRecord = {
        actor: record.actor,
        batchSize: record.batchSize,
        recordedAt: record.recordedAt,
        message: record.message,
      };
      window.sessionStorage.setItem(unconfirmedKey(actor), JSON.stringify(minimal));
    }
    window.dispatchEvent(new Event(UNCONFIRMED_EVENT));
  } catch { /* storage unavailable; in-memory state still enforces the fence */ }
}

const fieldClass =
  "dash-focus w-full rounded-lg border border-dash-control bg-dash-surface px-3 py-2 text-sm text-foreground placeholder:text-dash-muted";

type FilterState = {
  search: string;
  programCode: string;
  yearLevel: string;
  active: "all" | "active" | "inactive";
};

const defaultFilters: FilterState = {
  search: "",
  programCode: "",
  yearLevel: "",
  active: "all",
};

export function InstitutionalRosterWorkspace({
  expectedActor,
  initialStudents,
  initialSummary,
}: {
  expectedActor: string;
  initialStudents: RosterReadResult<InstitutionalStudentPage>;
  initialSummary: RosterReadResult<PopulationSummary>;
}) {
  const [students, setStudents] = useState<RosterReadResult<InstitutionalStudentPage>>(initialStudents);
  const [summary, setSummary] = useState<RosterReadResult<PopulationSummary>>(initialSummary);
  const [draftSearch, setDraftSearch] = useState("");
  const [filters, setFilters] = useState<FilterState>(defaultFilters);
  const [offset, setOffset] = useState(0);
  const [loading, setLoading] = useState(false);
  const [refreshNotice, setRefreshNotice] = useState("");
  const [refreshNoticeTone, setRefreshNoticeTone] = useState<"success" | "warning">("success");
  const [searchError, setSearchError] = useState("");
  const [localUnconfirmed, setLocalUnconfirmed] = useState<UnconfirmedImportRecord | null>(null);
  const storedUnconfirmedRaw = useSyncExternalStore(
    subscribeUnconfirmed,
    () => readUnconfirmedRaw(expectedActor),
    () => null,
  );
  const unconfirmedBatch = useMemo(
    () => localUnconfirmed ?? parseUnconfirmedRecord(storedUnconfirmedRaw, expectedActor),
    [localUnconfirmed, storedUnconfirmedRaw, expectedActor],
  );
  const [accessDeniedMessage, setAccessDeniedMessage] = useState<string | null>(() =>
    initialStudents.status === "denied"
      ? initialStudents.message
      : initialSummary.status === "denied"
        ? initialSummary.message
        : null,
  );
  const requestSeq = useRef(0);
  const live = useRef(true);
  const deniedRef = useRef(accessDeniedMessage !== null);

  useEffect(() => {
    live.current = true;
    return () => { live.current = false; };
  }, []);

  const handleUnconfirmedChange = useCallback((record: UnconfirmedImportRecord | null) => {
    setLocalUnconfirmed(record);
    writeUnconfirmedRecord(expectedActor, record);
    if (record) {
      setRefreshNotice("");
    }
  }, [expectedActor]);

  const clearPrivilegedState = useCallback((message: string) => {
    deniedRef.current = true;
    requestSeq.current += 1;
    const denied = { status: "denied" as const, message };
    setAccessDeniedMessage(message);
    setStudents(denied);
    setSummary(denied);
    setDraftSearch("");
    setFilters(defaultFilters);
    setOffset(0);
    setRefreshNotice("");
    setSearchError("");
    setLoading(false);
  }, []);

  const programs = useMemo(() => {
    if (accessDeniedMessage !== null) return [];
    const set = new Set<string>();
    if (summary.status === "ok") {
      for (const pair of summary.data.pairs) set.add(pair.program_code);
    }
    if (filters.programCode) set.add(filters.programCode);
    return Array.from(set).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  }, [accessDeniedMessage, summary, filters.programCode]);

  const fetchRoster = useCallback(async (
    nextFilters: FilterState,
    nextOffset: number,
    options?: { includeSummary?: boolean; notice?: string; noticeTone?: "success" | "warning"; failureNotice?: string },
  ) => {
    if (deniedRef.current) return;
    const seq = ++requestSeq.current;
    setLoading(true);
    setRefreshNotice("");
    setSearchError("");
    try {
      const response = await browseInstitutionalRoster(expectedActor, {
        search: nextFilters.search || null,
        programCode: nextFilters.programCode || null,
        yearLevel: nextFilters.yearLevel ? Number(nextFilters.yearLevel) : null,
        active: nextFilters.active === "all" ? null : nextFilters.active === "active",
        limit: ROSTER_PAGE_SIZE,
        offset: nextOffset,
        includeSummary: options?.includeSummary,
      });
      if (!live.current || deniedRef.current || seq !== requestSeq.current || response.actor !== expectedActor) return;
      if (response.students.status === "denied" || response.summary?.status === "denied") {
        const message = response.students.status === "denied"
          ? response.students.message
          : (response.summary as Extract<RosterReadResult<PopulationSummary>, { status: "denied" }>).message;
        clearPrivilegedState(message);
        return;
      }
      setStudents(response.students);
      if (response.summary) setSummary(response.summary);
      setOffset(nextOffset);
      if (response.students.status === "ok" && options?.notice) {
        setRefreshNoticeTone(options.noticeTone ?? "success");
        setRefreshNotice(options.notice);
      } else if (response.students.status !== "ok" && options?.failureNotice) {
        setRefreshNoticeTone("warning");
        setRefreshNotice(options.failureNotice);
      }
    } catch {
      if (!live.current || deniedRef.current || seq !== requestSeq.current) return;
      setStudents({
        status: "unavailable",
        message: "Institutional student directory is currently unavailable. Please retry.",
      });
      if (options?.failureNotice) {
        setRefreshNoticeTone("warning");
        setRefreshNotice(options.failureNotice);
      }
    } finally {
      if (live.current && !deniedRef.current && seq === requestSeq.current) setLoading(false);
    }
  }, [expectedActor, clearPrivilegedState]);

  const handleFilterChange = useCallback((patch: Partial<FilterState>) => {
    const next = { ...filters, ...patch };
    setFilters(next);
    void fetchRoster(next, 0);
  }, [filters, fetchRoster]);

  const handleSearchSubmit = useCallback((event: React.FormEvent) => {
    event.preventDefault();
    const normalized = normalizeRosterSearch(draftSearch);
    if (!normalized.ok) {
      setSearchError("Search must be 160 characters or fewer (and at most 1,024 UTF-8 bytes).");
      return;
    }
    setSearchError("");
    const next = { ...filters, search: normalized.value ?? "" };
    setFilters(next);
    void fetchRoster(next, 0);
  }, [draftSearch, filters, fetchRoster]);

  const handleResetFilters = useCallback(() => {
    setDraftSearch("");
    setSearchError("");
    setFilters(defaultFilters);
    void fetchRoster(defaultFilters, 0);
  }, [fetchRoster]);

  const handleImported = useCallback((count: number) => {
    if (deniedRef.current) return;
    setDraftSearch("");
    setSearchError("");
    setFilters(defaultFilters);
    void fetchRoster(defaultFilters, 0, {
      includeSummary: true,
      noticeTone: "success",
      notice: `Roster refreshed from the Backend after importing ${count} ${count === 1 ? "record" : "records"}.`,
    });
  }, [fetchRoster]);

  const handleVerifyRequested = useCallback(() => {
    if (deniedRef.current) return;
    void fetchRoster(filters, 0, {
      includeSummary: true,
      noticeTone: "warning",
      notice:
        "Directory refreshed (read-only). This view excludes raw institutional emails and cannot prove whether the entire unconfirmed batch committed, including email updates.",
      failureNotice:
        "Directory refresh failed. The import outcome remains unconfirmed and the hold stays active.",
    });
  }, [filters, fetchRoster]);

  if (accessDeniedMessage !== null) {
    return (
      <Card>
        <CardContent className="space-y-4 pt-6">
          <div role="alert" className="rounded-xl border border-dash-error-fg/25 bg-dash-error-bg p-4 text-sm text-dash-error-fg">
            <p className="font-semibold">Administrator access unavailable</p>
            <p className="mt-1">{accessDeniedMessage}</p>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <Button type="button" variant="outline" size="sm" onClick={() => window.location.reload()}>
              Reload page
            </Button>
            <Link
              href="/organizations"
              className="dash-focus inline-flex min-h-10 items-center justify-center rounded-lg border border-dash-control bg-dash-surface px-4 py-2 text-sm font-medium text-foreground no-underline hover:bg-dash-elevated"
            >
              Back to organizations
            </Link>
          </div>
        </CardContent>
      </Card>
    );
  }

  const hasActiveFilters = Boolean(
    filters.search.trim() || filters.programCode || filters.yearLevel || filters.active !== "all",
  );
  const total = students.status === "ok" ? students.data.total : 0;
  const pageCount = Math.max(1, Math.ceil(total / ROSTER_PAGE_SIZE));
  const currentPage = Math.floor(offset / ROSTER_PAGE_SIZE) + 1;
  const rangeStart = total === 0 ? 0 : offset + 1;
  const rangeEnd = Math.min(offset + ROSTER_PAGE_SIZE, total);

  return (
    <div className="space-y-6">
      <div className="grid gap-3 sm:grid-cols-3">
        <div className="rounded-xl border border-dash-border bg-dash-surface p-4">
          <p className="text-xs font-semibold uppercase tracking-wide text-dash-muted">Active students</p>
          <p className="mt-1 text-2xl font-bold tabular-nums text-foreground">
            {summary.status === "ok" ? summary.data.active_student_count.toLocaleString() : "—"}
          </p>
          <p className="mt-1 text-xs text-dash-muted">Institutional active roster count</p>
        </div>
        <div className="rounded-xl border border-dash-border bg-dash-surface p-4">
          <p className="text-xs font-semibold uppercase tracking-wide text-dash-muted">Program/year groups</p>
          <p className="mt-1 text-2xl font-bold tabular-nums text-foreground">
            {summary.status === "ok" ? summary.data.total_pairs.toLocaleString() : "—"}
          </p>
          <p className="mt-1 text-xs text-dash-muted">Active combinations available for organizations</p>
        </div>
        <div className="rounded-xl border border-dash-border bg-dash-surface p-4">
          <p className="text-xs font-semibold uppercase tracking-wide text-dash-muted">Directory view</p>
          <p className="mt-1 text-2xl font-bold tabular-nums text-foreground">
            {students.status === "ok" ? students.data.total.toLocaleString() : "—"}
          </p>
          <p className="mt-1 text-xs text-dash-muted">
            {hasActiveFilters ? "Matching current filters" : "Total institutional records"}
          </p>
        </div>
      </div>

      <Card>
        <CardHeader className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <CardTitle>Institutional student directory</CardTitle>
            <CardDescription>
              Browse verified roster records across all programs. Raw institutional emails are never displayed.
            </CardDescription>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              isLoading={loading}
              onClick={() => void fetchRoster(filters, offset, { includeSummary: true })}
            >
              <Icon name="refresh" />
              Refresh
            </Button>
            <a
              href="#roster-import-section"
              className="dash-focus inline-flex min-h-10 items-center justify-center gap-1.5 rounded-lg bg-dash-primary px-3.5 py-2 text-xs font-medium text-dash-on-primary no-underline hover:brightness-95 dark:hover:brightness-110"
            >
              <Icon name="upload" />
              Import CSV
            </a>
          </div>
        </CardHeader>
        <CardContent className="space-y-4">
          <form onSubmit={handleSearchSubmit} aria-label="Filter institutional students" className="grid gap-3 md:grid-cols-[minmax(0,1.6fr)_repeat(3,minmax(0,0.8fr))_auto] md:items-end">
            <div>
              <label htmlFor="roster-search" className="mb-1 block text-xs font-medium text-dash-muted">
                Search student ID or name
              </label>
              <input
                id="roster-search"
                type="search"
                value={draftSearch}
                onChange={e => {
                  setDraftSearch(e.target.value);
                  if (searchError) setSearchError("");
                }}
                aria-invalid={searchError ? "true" : undefined}
                aria-describedby={searchError ? "roster-search-error" : undefined}
                placeholder="e.g. 2024-0001 or Reyes"
                className={fieldClass}
              />
            </div>
            <div>
              <label htmlFor="roster-program" className="mb-1 block text-xs font-medium text-dash-muted">
                Program
              </label>
              <select
                id="roster-program"
                value={filters.programCode}
                onChange={e => handleFilterChange({ programCode: e.target.value })}
                className={fieldClass}
              >
                <option value="">All programs</option>
                {programs.map(code => (
                  <option key={code} value={code}>{code}</option>
                ))}
              </select>
            </div>
            <div>
              <label htmlFor="roster-year" className="mb-1 block text-xs font-medium text-dash-muted">
                Year level
              </label>
              <select
                id="roster-year"
                value={filters.yearLevel}
                onChange={e => handleFilterChange({ yearLevel: e.target.value })}
                className={fieldClass}
              >
                <option value="">All years</option>
                {[1, 2, 3, 4, 5, 6].map(y => (
                  <option key={y} value={String(y)}>Year {y}</option>
                ))}
              </select>
            </div>
            <div>
              <label htmlFor="roster-status" className="mb-1 block text-xs font-medium text-dash-muted">
                Status
              </label>
              <select
                id="roster-status"
                value={filters.active}
                onChange={e => handleFilterChange({ active: e.target.value as FilterState["active"] })}
                className={fieldClass}
              >
                <option value="all">All statuses</option>
                <option value="active">Active only</option>
                <option value="inactive">Inactive only</option>
              </select>
            </div>
            <div className="flex items-center gap-2">
              <Button type="submit" variant="primary" size="md" disabled={loading}>
                Search
              </Button>
              {hasActiveFilters && (
                <Button type="button" variant="ghost" size="md" disabled={loading} onClick={handleResetFilters}>
                  Clear
                </Button>
              )}
            </div>
          </form>

          {searchError && (
            <p id="roster-search-error" role="alert" className="rounded-lg border border-dash-error-fg/25 bg-dash-error-bg px-3.5 py-2 text-sm text-dash-error-fg">
              {searchError}
            </p>
          )}

          {refreshNotice && (
            <p
              role="status"
              aria-live="polite"
              className={
                refreshNoticeTone === "warning"
                  ? "rounded-lg border border-dash-warning-fg/30 bg-dash-warning-bg px-3.5 py-2 text-sm text-dash-warning-fg"
                  : "rounded-lg border border-dash-success-fg/25 bg-dash-success-bg px-3.5 py-2 text-sm text-dash-success-fg"
              }
            >
              {refreshNotice}
            </p>
          )}

          {loading ? (
            <div role="status" aria-live="polite" className="space-y-2.5 py-2">
              <p className="text-xs font-medium text-dash-muted">Loading institutional student records…</p>
              <div aria-hidden="true" className="space-y-2 motion-safe:animate-pulse">
                {[0, 1, 2, 3, 4].map(i => (
                  <div key={i} className="h-11 rounded-lg bg-dash-elevated" />
                ))}
              </div>
            </div>
          ) : students.status !== "ok" ? (
            <div role="alert" className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-dash-error-fg/25 bg-dash-error-bg p-4 text-sm text-dash-error-fg">
              <div className="space-y-1">
                <p className="font-semibold">Student directory unavailable</p>
                <p>{students.message}</p>
              </div>
              <Button type="button" variant="outline" size="sm" onClick={() => void fetchRoster(filters, offset, { includeSummary: true })}>
                Retry
              </Button>
            </div>
          ) : students.data.items.length === 0 ? (
            <div className="rounded-xl border border-dashed border-dash-border bg-dash-elevated/40 p-8 text-center">
              <p className="text-sm font-semibold text-foreground">
                {hasActiveFilters ? "No students match your filters" : "No institutional students found"}
              </p>
              <p className="mt-1 text-sm text-dash-muted">
                {hasActiveFilters
                  ? "Try clearing or broadening your search term, program, year level, or status filter."
                  : "Upload a student CSV below to populate the shared institutional roster."}
              </p>
              {hasActiveFilters && (
                <div className="mt-4">
                  <Button type="button" variant="outline" size="sm" onClick={handleResetFilters}>
                    Clear filters
                  </Button>
                </div>
              )}
            </div>
          ) : (
            <>
              <div className="overflow-x-auto rounded-lg border border-dash-border">
                <table className="w-full min-w-[42rem] text-left text-sm">
                  <caption className="sr-only">Institutional student roster</caption>
                  <thead className="bg-dash-elevated text-xs uppercase tracking-wide text-dash-muted">
                    <tr>
                      <th scope="col" className="px-4 py-3 font-semibold">Student ID</th>
                      <th scope="col" className="px-4 py-3 font-semibold">Full name</th>
                      <th scope="col" className="px-4 py-3 font-semibold">Program</th>
                      <th scope="col" className="px-4 py-3 font-semibold">Year</th>
                      <th scope="col" className="px-4 py-3 font-semibold">Status</th>
                      <th scope="col" className="px-4 py-3 font-semibold">Institutional email</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-dash-border bg-dash-surface">
                    {students.data.items.map(student => (
                      <tr key={student.student_id} className="hover:bg-dash-elevated/50">
                        <td className="px-4 py-3 font-mono text-xs font-medium tabular-nums sm:text-sm">
                          {student.student_id}
                        </td>
                        <td className="px-4 py-3 font-medium text-foreground">{student.full_name}</td>
                        <td className="px-4 py-3 text-foreground">{student.program_code}</td>
                        <td className="px-4 py-3 tabular-nums text-foreground">Year {student.year_level}</td>
                        <td className="px-4 py-3">
                          <Badge variant={student.active ? "success" : "default"} dot>
                            {student.active ? "Active" : "Inactive"}
                          </Badge>
                        </td>
                        <td className="px-4 py-3">
                          <Badge variant={student.has_institutional_email ? "info" : "outline"}>
                            {student.has_institutional_email ? "Email on file" : "No email"}
                          </Badge>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3 pt-1 text-sm text-dash-muted">
                <p className="tabular-nums">
                  Showing <strong className="text-foreground">{rangeStart}–{rangeEnd}</strong> of{" "}
                  <strong className="text-foreground">{total.toLocaleString()}</strong>{" "}
                  {total === 1 ? "student" : "students"} · Page {currentPage} of {pageCount}
                </p>
                <nav aria-label="Institutional roster pagination" className="flex items-center gap-2">
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={loading || offset === 0}
                    onClick={() => void fetchRoster(filters, Math.max(0, offset - ROSTER_PAGE_SIZE))}
                  >
                    <Icon name="chevronLeft" />
                    Previous
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={loading || offset + ROSTER_PAGE_SIZE >= total}
                    onClick={() => void fetchRoster(filters, offset + ROSTER_PAGE_SIZE)}
                  >
                    Next
                    <Icon name="chevronRight" />
                  </Button>
                </nav>
              </div>
            </>
          )}
        </CardContent>
      </Card>

      <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1.4fr)_minmax(0,0.8fr)]">
        <Card id="roster-import-section" className="scroll-mt-20">
          <CardHeader>
            <CardTitle>Import or update student records</CardTitle>
            <CardDescription>
              Upload a validated CSV batch. Confirmed imports automatically refresh the student directory above.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <RosterImportForm
              key={expectedActor}
              expectedActor={expectedActor}
              onImported={handleImported}
              onVerifyRequested={handleVerifyRequested}
              unconfirmedBatch={unconfirmedBatch}
              onUnconfirmedChange={handleUnconfirmedChange}
            />
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Continue to organization setup</CardTitle>
            <CardDescription>How the shared roster connects to organizations and events</CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <p className="text-sm leading-relaxed text-dash-muted">
              For A2 events, set programs and year levels under <strong className="text-foreground">Academic population</strong> in each organization.
              Event managers choose an audience within those groups and review the event roster before freezing it.
              This import does not assign officer roles or change frozen rosters.
              Legacy BSIT events still use their selected year levels.
            </p>
            <Link
              href="/organizations"
              className="dash-focus inline-flex min-h-10 items-center justify-center gap-2 rounded-lg border border-dash-control bg-dash-surface px-4 py-2 text-sm font-medium text-foreground no-underline hover:bg-dash-elevated"
            >
              Manage organization populations
              <Icon name="chevronRight" />
            </Link>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
