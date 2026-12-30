"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useActionState, useEffect, useMemo, useRef, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import type { PopulationSummary } from "@/lib/institutional-roster";
import { savePopulation, type SetupState } from "./entry-actions";
import {
  formatPairs,
  MAX_POPULATION_PAIRS,
  MAX_POPULATION_PROGRAMS,
  pairs,
  type Pair,
  type Audience,
  type Rules,
} from "./obligation-contract";
import { formatCentavos } from "./contract";

const field = "dash-focus w-full rounded-lg border border-dash-control bg-dash-surface px-3 py-2 text-sm text-foreground placeholder:text-dash-muted";
const initial: SetupState = { status: "idle", message: "" };

const pairId = (p: Pair) => `${p.program_code}:${p.year_level}`;

type CatalogEntry = Pair & {
  active_student_count: number | null;
  configured: boolean;
  zeroActivePreserved: boolean;
};

function buildCatalog(
  configured: Pair[],
  orgSummary: PopulationSummary | null,
  institutionalSummary: PopulationSummary | null,
): CatalogEntry[] {
  const map = new Map<string, CatalogEntry>();
  const orgCounts = new Map<string, number>();
  if (orgSummary) {
    for (const p of orgSummary.pairs) {
      orgCounts.set(pairId(p), p.active_student_count);
    }
  }

  if (institutionalSummary) {
    for (const p of institutionalSummary.pairs) {
      map.set(pairId(p), {
        program_code: p.program_code,
        year_level: p.year_level,
        active_student_count: p.active_student_count,
        configured: false,
        zeroActivePreserved: false,
      });
    }
  }

  for (const p of configured) {
    const key = pairId(p);
    const existing = map.get(key);
    if (existing) {
      existing.configured = true;
    } else {
      const count = orgCounts.has(key)
        ? orgCounts.get(key)!
        : institutionalSummary !== null
          ? 0
          : null;
      map.set(key, {
        program_code: p.program_code,
        year_level: p.year_level,
        active_student_count: count,
        configured: true,
        zeroActivePreserved: count === 0,
      });
    }
  }

  return Array.from(map.values()).sort((a, b) =>
    a.program_code < b.program_code ? -1 : a.program_code > b.program_code ? 1 : a.year_level - b.year_level,
  );
}

function groupByProgram<T extends Pair>(items: T[]): Array<{ program: string; items: T[] }> {
  const groups = new Map<string, T[]>();
  for (const item of items) {
    const list = groups.get(item.program_code);
    if (list) list.push(item);
    else groups.set(item.program_code, [item]);
  }
  return Array.from(groups.entries()).map(([program, list]) => ({ program, items: list }));
}

function PopulationSelector({
  population,
  orgSummary,
  institutionalSummary,
  pending,
}: {
  population: Pair[];
  orgSummary: PopulationSummary | null;
  institutionalSummary: PopulationSummary | null;
  pending: boolean;
}) {
  const catalog = useMemo(
    () => buildCatalog(population, orgSummary, institutionalSummary),
    [population, orgSummary, institutionalSummary],
  );
  const catalogByKey = useMemo(() => new Map(catalog.map(c => [pairId(c), c])), [catalog]);
  const [selected, setSelected] = useState<Pair[]>(() => pairs(population, false) ?? population);
  const [search, setSearch] = useState("");
  const [limitFeedback, setLimitFeedback] = useState("");

  const selectedKeys = useMemo(() => new Set(selected.map(pairId)), [selected]);
  const selectedPrograms = useMemo(() => new Set(selected.map(p => p.program_code)), [selected]);
  const catalogProgramsCount = useMemo(() => new Set(catalog.map(c => c.program_code)).size, [catalog]);
  const query = search.trim().toLowerCase();

  const filteredCatalog = useMemo(() => {
    if (!query) return catalog;
    return catalog.filter(item => {
      const label = `${item.program_code} year ${item.year_level}`.toLowerCase();
      return item.program_code.toLowerCase().includes(query) || label.includes(query);
    });
  }, [catalog, query]);

  const grouped = useMemo(() => groupByProgram(filteredCatalog), [filteredCatalog]);

  const selectedActiveStudents = useMemo(() => {
    let total = 0;
    let hasUnknown = false;
    for (const pair of selected) {
      const entry = catalogByKey.get(pairId(pair));
      if (entry && entry.active_student_count !== null) total += entry.active_student_count;
      else hasUnknown = true;
    }
    return { total, hasUnknown };
  }, [selected, catalogByKey]);

  const preservedZeroCount = useMemo(
    () => selected.filter(p => catalogByKey.get(pairId(p))?.zeroActivePreserved).length,
    [selected, catalogByKey],
  );

  function togglePair(pair: Pair) {
    const key = pairId(pair);
    const exists = selected.some(x => pairId(x) === key);
    if (!exists) {
      const nextPrograms = new Set(selected.map(x => x.program_code));
      nextPrograms.add(pair.program_code);
      if (nextPrograms.size > MAX_POPULATION_PROGRAMS) {
        setLimitFeedback(
          `Cannot add ${pair.program_code} Year ${pair.year_level}: organizations support at most ${MAX_POPULATION_PROGRAMS} distinct programs (${selectedPrograms.size}/${MAX_POPULATION_PROGRAMS} selected). Clear another program first.`,
        );
        return;
      }
      if (selected.length + 1 > MAX_POPULATION_PAIRS) {
        setLimitFeedback(
          `Cannot add ${pair.program_code} Year ${pair.year_level}: organizations support at most ${MAX_POPULATION_PAIRS} program/year groups (${selected.length}/${MAX_POPULATION_PAIRS} selected). Clear a group first.`,
        );
        return;
      }
    }
    const next = exists
      ? selected.filter(x => pairId(x) !== key)
      : [...selected, { program_code: pair.program_code, year_level: pair.year_level }];
    const validated = pairs(next, false);
    if (!validated) {
      setLimitFeedback(
        `Selection could not be updated because it exceeds the ${MAX_POPULATION_PROGRAMS}-program or ${MAX_POPULATION_PAIRS}-group limit.`,
      );
      return;
    }
    setLimitFeedback("");
    setSelected(validated);
  }

  function selectMany(targets: Pair[]) {
    const nextMap = new Map(selected.map(x => [pairId(x), x]));
    for (const t of targets) {
      nextMap.set(pairId(t), { program_code: t.program_code, year_level: t.year_level });
    }
    const candidate = Array.from(nextMap.values());
    const nextPrograms = new Set(candidate.map(x => x.program_code));
    if (nextPrograms.size > MAX_POPULATION_PROGRAMS) {
      const remaining = Math.max(0, MAX_POPULATION_PROGRAMS - selectedPrograms.size);
      setLimitFeedback(
        `Cannot select all ${targets.length} groups: that would require ${nextPrograms.size} distinct programs (maximum is ${MAX_POPULATION_PROGRAMS}). Existing selections were kept. ${
          remaining === 0
            ? "Clear an existing program first"
            : `Only ${remaining} more ${remaining === 1 ? "program" : "programs"} can be added`
        }, or filter to a smaller subset.`,
      );
      return;
    }
    if (candidate.length > MAX_POPULATION_PAIRS) {
      const remaining = Math.max(0, MAX_POPULATION_PAIRS - selected.length);
      setLimitFeedback(
        `Cannot select all ${targets.length} groups: that would require ${candidate.length} groups (maximum is ${MAX_POPULATION_PAIRS}). Existing selections were kept. Only ${remaining} more ${remaining === 1 ? "group" : "groups"} can be added.`,
      );
      return;
    }
    const validated = pairs(candidate, false);
    if (!validated) {
      setLimitFeedback(
        `Bulk selection could not be applied because it exceeds the ${MAX_POPULATION_PROGRAMS}-program or ${MAX_POPULATION_PAIRS}-group limit. Existing selections were kept.`,
      );
      return;
    }
    setLimitFeedback("");
    setSelected(validated);
  }

  function clearMany(targets: Pair[]) {
    const remove = new Set(targets.map(pairId));
    setLimitFeedback("");
    setSelected(prev => prev.filter(x => !remove.has(pairId(x))));
  }

  const allFilteredSelected = filteredCatalog.length > 0 && filteredCatalog.every(item => selectedKeys.has(pairId(item)));
  const anyFilteredSelected = filteredCatalog.some(item => selectedKeys.has(pairId(item)));

  return (
    <div className="space-y-4">
      <input type="hidden" name="population" value={formatPairs(selected)} />

      <div className="grid gap-3 rounded-xl border border-dash-border bg-dash-elevated/40 p-3.5 sm:grid-cols-2">
        <div>
          <p className="text-xs font-semibold uppercase tracking-wide text-dash-muted">Selected groups</p>
          <p className="mt-0.5 text-lg font-bold tabular-nums text-foreground">
            {selected.length} {selected.length === 1 ? "group" : "groups"}
          </p>
          <p className="mt-0.5 text-xs tabular-nums text-dash-muted">
            {selectedPrograms.size} / {MAX_POPULATION_PROGRAMS} programs · {selected.length} / {MAX_POPULATION_PAIRS} pairs max
          </p>
          {preservedZeroCount > 0 && (
            <p className="mt-0.5 text-xs text-dash-warning-fg">
              Includes {preservedZeroCount} configured {preservedZeroCount === 1 ? "group" : "groups"} with 0 active students
            </p>
          )}
        </div>
        <div>
          <p className="text-xs font-semibold uppercase tracking-wide text-dash-muted">Active roster students</p>
          <p className="mt-0.5 text-lg font-bold tabular-nums text-foreground">
            {selectedActiveStudents.hasUnknown && selected.length > 0 ? "—" : selectedActiveStudents.total.toLocaleString()}
          </p>
          <p className="mt-0.5 text-xs text-dash-muted">
            Institutional active roster count only (not frozen event eligibility).
          </p>
        </div>
      </div>

      {institutionalSummary === null && (
        <div role="status" className="rounded-lg border border-dash-warning-fg/25 bg-dash-warning-bg px-3.5 py-2.5 text-sm text-dash-warning-fg">
          Institutional program catalog is currently unavailable. Existing configured groups are preserved below; reload once the roster summary service is reachable to add new program/year groups.
        </div>
      )}

      {catalog.length > 0 ? (
        <div className="space-y-3">
          <div className="flex flex-col gap-2 sm:flex-row sm:items-end sm:justify-between">
            <div className="flex-1">
              <label htmlFor="population-search" className="mb-1 block text-xs font-medium text-dash-muted">
                Search authoritative programs and year levels
              </label>
              <input
                id="population-search"
                type="search"
                value={search}
                onChange={e => setSearch(e.target.value)}
                placeholder="Filter by program code or year (e.g. BSIT, Year 2)"
                className={field}
              />
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={filteredCatalog.length === 0 || allFilteredSelected}
                onClick={() => selectMany(filteredCatalog)}
              >
                {query ? `Select matching (${filteredCatalog.length})` : `Select all (${filteredCatalog.length})`}
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                disabled={!anyFilteredSelected}
                onClick={() => clearMany(filteredCatalog)}
              >
                {query ? "Clear matching" : "Clear all"}
              </Button>
            </div>
          </div>

          {(catalogProgramsCount > MAX_POPULATION_PROGRAMS || catalog.length > MAX_POPULATION_PAIRS) && (
            <p role="status" className="rounded-lg border border-dash-info-fg/25 bg-dash-info-bg px-3.5 py-2 text-xs text-dash-info-fg">
              Catalog has {catalogProgramsCount} programs ({catalog.length} groups). Organizations support up to {MAX_POPULATION_PROGRAMS} distinct programs and {MAX_POPULATION_PAIRS} program/year pairs; filter or select programs individually within those limits.
            </p>
          )}

          {limitFeedback && (
            <div role="alert" className="rounded-lg border border-dash-warning-fg/30 bg-dash-warning-bg px-3.5 py-2.5 text-sm text-dash-warning-fg">
              {limitFeedback}
            </div>
          )}

          {grouped.length === 0 ? (
            <p className="rounded-lg border border-dashed border-dash-border p-4 text-center text-sm text-dash-muted">
              No program/year groups match &ldquo;{search.trim()}&rdquo;.
            </p>
          ) : (
            <div className="max-h-96 space-y-3 overflow-y-auto pr-1" role="region" aria-label="Authoritative program and year selector">
              {grouped.map(({ program, items }) => {
                const selectedInGroup = items.filter(i => selectedKeys.has(pairId(i))).length;
                const groupActiveTotal = items.reduce((sum, i) => sum + (i.active_student_count ?? 0), 0);
                const allGroupSelected = selectedInGroup === items.length;
                return (
                  <fieldset key={program} className="rounded-xl border border-dash-border bg-dash-surface p-3.5">
                    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-dash-border pb-2.5">
                      <div className="flex flex-wrap items-center gap-2">
                        <legend className="text-sm font-semibold text-foreground">{program}</legend>
                        <Badge variant={selectedInGroup > 0 ? "primary" : "default"}>
                          {selectedInGroup}/{items.length} selected
                        </Badge>
                        <span className="text-xs tabular-nums text-dash-muted">
                          {groupActiveTotal.toLocaleString()} active {groupActiveTotal === 1 ? "student" : "students"}
                        </span>
                      </div>
                      <div className="flex items-center gap-1.5">
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          disabled={allGroupSelected}
                          aria-label={`Select all ${program}`}
                          onClick={() => selectMany(items)}
                        >
                          Select all
                        </Button>
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          disabled={selectedInGroup === 0}
                          aria-label={`Clear ${program}`}
                          onClick={() => clearMany(items)}
                        >
                          Clear
                        </Button>
                      </div>
                    </div>
                    <div className="mt-3 grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
                      {items.map(item => {
                        const key = pairId(item);
                        const checked = selectedKeys.has(key);
                        return (
                          <label
                            key={key}
                            className={`flex cursor-pointer items-center justify-between gap-2 rounded-lg border px-3 py-2 text-sm transition-colors ${
                              checked
                                ? "border-dash-focus bg-dash-brand-soft/60 text-foreground"
                                : "border-dash-border bg-dash-surface text-foreground hover:bg-dash-elevated"
                            }`}
                          >
                            <span className="flex items-center gap-2 font-medium">
                              <input
                                type="checkbox"
                                checked={checked}
                                onChange={() => togglePair(item)}
                                className="accent-dash-primary"
                                aria-label={`${item.program_code} Year ${item.year_level}`}
                              />
                              Year {item.year_level}
                            </span>
                            {item.zeroActivePreserved ? (
                              <Badge variant="warning">0 active</Badge>
                            ) : item.active_student_count !== null ? (
                              <span className="text-xs tabular-nums text-dash-muted">
                                {item.active_student_count.toLocaleString()}
                              </span>
                            ) : null}
                          </label>
                        );
                      })}
                    </div>
                  </fieldset>
                );
              })}
            </div>
          )}
        </div>
      ) : (
        <p className="rounded-lg border border-dashed border-dash-border p-4 text-sm text-dash-muted">
          No active students are in the institutional roster yet.{" "}
          <Link href="/roster/import" className="dash-focus font-semibold text-dash-brand-text underline underline-offset-2">
            Import students in the institutional roster
          </Link>{" "}
          first, then return here to assign groups.
        </p>
      )}

      <div className="space-y-2">
        <p className="text-xs font-semibold uppercase tracking-wide text-dash-muted">
          Proposed academic population ({selected.length})
        </p>
        {selected.length === 0 ? (
          <p className="text-sm text-dash-muted">No groups selected. Saving an empty population disables new A2 event setup.</p>
        ) : (
          <ul aria-label="Proposed academic population" className="flex flex-wrap gap-2">
            {selected.map(pair => {
              const entry = catalogByKey.get(pairId(pair));
              return (
                <li
                  key={formatPairs([pair])}
                  className="inline-flex items-center gap-2 rounded-full border border-dash-border bg-dash-surface py-1 pl-3 pr-1.5 text-xs font-medium text-foreground"
                >
                  <span>
                    {pair.program_code} · Year {pair.year_level}
                    {entry && entry.active_student_count !== null && (
                      <span className="ml-1 tabular-nums text-dash-muted">
                        ({entry.active_student_count})
                      </span>
                    )}
                  </span>
                  <button
                    type="button"
                    aria-label={`Remove ${pair.program_code} year ${pair.year_level}`}
                    onClick={() => togglePair(pair)}
                    className="dash-focus inline-flex size-6 items-center justify-center rounded-full text-dash-muted hover:bg-dash-elevated hover:text-foreground"
                  >
                    ×
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </div>

      <p className="text-sm text-dash-muted">
        Replacing the population updates this organization&apos;s eligible A2 program/year groups. Frozen events are unchanged.
      </p>
      <label className="flex items-start gap-2.5 text-sm">
        <input type="checkbox" required name="confirm_population" value="yes" className="mt-0.5 accent-dash-primary" />
        I reviewed this replacement and reconciled any earlier unconfirmed change.
      </label>
      <Button type="submit" isLoading={pending}>Replace population</Button>
    </div>
  );
}

type ScopedPopulationState = SetupState & { scope?: string };

export function PopulationPanel({
  org,
  actor,
  population,
  editable,
  orgSummary = null,
  institutionalSummary = null,
}: {
  org: string;
  actor: string;
  population: Pair[] | null;
  editable: boolean;
  orgSummary?: PopulationSummary | null;
  institutionalSummary?: PopulationSummary | null;
}) {
  const scope = org + ":" + actor;
  const [rawState, action, pending] = useActionState<ScopedPopulationState, FormData>(async (prior, form) => ({
    ...(await savePopulation(org, actor, population ?? [], prior, form)),
    scope,
  }), initial);
  const state = rawState.scope === undefined || rawState.scope === scope ? rawState : initial;
  const router = useRouter();
  const requested = useRef<ScopedPopulationState | null>(null);
  const [settled, setSettled] = useState<ScopedPopulationState | null>(null);
  const confirmed = state.status === "success" ? state.confirmedPopulation : undefined;
  const matchesConfirmed = population !== null && confirmed !== undefined && formatPairs(population) === formatPairs(confirmed);
  if (state.status === "success" && matchesConfirmed && settled !== state) setSettled(state);
  const current = state.status === "success" && (settled === state || matchesConfirmed);
  const awaiting = state.status === "success" && !current;

  useEffect(() => {
    // Revalidation may already have delivered the new props. Never replay a write.
    if (!awaiting || requested.current === state || !editable || population === null) return;
    requested.current = state;
    try { router.refresh(); } catch { /* retain explicit recovery and confirmed feedback */ }
  }, [awaiting, editable, population, router, state]);

  const orgCounts = useMemo(() => {
    const map = new Map<string, number>();
    if (orgSummary) {
      for (const p of orgSummary.pairs) map.set(pairId(p), p.active_student_count);
    }
    return map;
  }, [orgSummary]);

  const groupedCurrent = useMemo(() => groupByProgram(population ?? []), [population]);

  return (
    <section className="space-y-4">
      <p className="text-sm text-dash-muted">
        Organizations derive their academic population from the shared institutional roster rather than uploading separate student lists. They do not grant officer roles.{" "}
        <Link href={`/organizations/${org}/events`} className="dash-focus font-medium text-dash-brand-text underline underline-offset-2">
          Open events
        </Link>{" "}
        to select an A2 audience and preview the roster before freezing.
      </p>

      {population === null ? (
        <p role="status" className="rounded-lg border border-dash-warning-fg/25 bg-dash-warning-bg px-3.5 py-2.5 text-sm text-dash-warning-fg">
          Academic population unavailable. Reload before configuring A2 events.
        </p>
      ) : (
        <>
          <div className="space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-xs font-semibold uppercase tracking-wide text-dash-muted">
                Current configured population
              </p>
              {orgSummary !== null && (
                <Badge variant="info">
                  {orgSummary.active_student_count.toLocaleString()} active {orgSummary.active_student_count === 1 ? "student" : "students"} · {orgSummary.total_pairs} {orgSummary.total_pairs === 1 ? "group" : "groups"}
                </Badge>
              )}
            </div>
            {population.length === 0 ? (
              <p className="text-sm text-dash-muted">
                No population configured. New A2 setup requires a nonempty population.
              </p>
            ) : (
              <div className="space-y-2">
                {groupedCurrent.map(({ program, items }) => (
                  <div key={program} className="flex flex-wrap items-center gap-2 text-sm">
                    <span className="font-semibold text-foreground">{program}:</span>
                    {items.map(item => {
                      const count = orgCounts.get(pairId(item));
                      return (
                        <Badge key={pairId(item)} variant={count === 0 ? "warning" : "default"}>
                          Year {item.year_level}
                          {count !== undefined ? ` · ${count} active` : ""}
                        </Badge>
                      );
                    })}
                  </div>
                ))}
              </div>
            )}
          </div>

          {!editable && (
            <p className="text-xs text-dash-muted">
              Read-only view. Only platform administrators can update an organization&apos;s academic population.
            </p>
          )}

          {editable && (
            <form aria-label="Replace organization population" action={action} className="space-y-4 border-t border-dash-border pt-4">
              <fieldset key={scope + ":" + formatPairs(population)} disabled={pending || awaiting || state.reloadRequired} className="space-y-4">
                <PopulationSelector
                  population={population}
                  orgSummary={orgSummary}
                  institutionalSummary={institutionalSummary}
                  pending={pending}
                />
              </fieldset>
              {state.message && (
                <p
                  role={state.status === "success" ? "status" : "alert"}
                  className={
                    state.status === "success"
                      ? "rounded-lg border border-dash-success-fg/25 bg-dash-success-bg px-3.5 py-2.5 text-sm text-dash-success-fg"
                      : "rounded-lg border border-dash-error-fg/25 bg-dash-error-bg px-3.5 py-2.5 text-sm text-dash-error-fg"
                  }
                >
                  {state.message}
                </p>
              )}
              {awaiting && (
                <p role="status" className="text-sm text-dash-muted">
                  Checking the latest population. Review current groups before editing again.
                </p>
              )}
              {(state.reloadRequired || awaiting) && (
                <Button type="button" variant="outline" onClick={() => window.location.reload()}>
                  Reload organization
                </Button>
              )}
            </form>
          )}
        </>
      )}
    </section>
  );
}

export type AudienceSelectionSummary = {
  regularMode: "selected" | "disabled";
  officerMode: "selected" | "disabled" | "all_eligible";
  regularPairs: Pair[];
  officerPairs: Pair[];
  regularActiveCount: number | null;
  officerActiveCount: number | null;
};

function sumActiveCounts(items: Pair[], countsByKey: Map<string, number>, hasSummary: boolean): number | null {
  if (!hasSummary) return null;
  let total = 0;
  for (const item of items) {
    const count = countsByKey.get(pairId(item));
    if (count === undefined) return null;
    total += count;
  }
  return total;
}

export function AudienceFields({
  population,
  value,
  orgSummary = null,
  onSelectionChange,
}: {
  population: Pair[];
  value?: Audience;
  orgSummary?: PopulationSummary | null;
  onSelectionChange?: (summary: AudienceSelectionSummary) => void;
}) {
  const [regular, setRegular] = useState<"selected" | "disabled">(value?.regular.mode ?? "selected");
  const [officer, setOfficer] = useState<"selected" | "disabled" | "all_eligible">(value?.officer.mode ?? "disabled");
  const [regularKeys, setRegularKeys] = useState<string[]>(() =>
    (value?.regular.pairs ?? []).map(p => formatPairs([p])),
  );
  const [officerKeys, setOfficerKeys] = useState<string[]>(() =>
    (value?.officer.pairs ?? []).map(p => formatPairs([p])),
  );
  const grouped = useMemo(() => groupByProgram(population), [population]);

  const countsByKey = useMemo(() => {
    const map = new Map<string, number>();
    if (orgSummary) {
      for (const p of orgSummary.pairs) map.set(pairId(p), p.active_student_count);
    }
    return map;
  }, [orgSummary]);

  const regularKeySet = useMemo(() => new Set(regularKeys), [regularKeys]);
  const officerKeySet = useMemo(() => new Set(officerKeys), [officerKeys]);

  const selectedRegularPairs = useMemo(
    () => population.filter(p => regularKeySet.has(formatPairs([p]))),
    [population, regularKeySet],
  );
  const selectedOfficerPairs = useMemo(
    () => population.filter(p => officerKeySet.has(formatPairs([p]))),
    [population, officerKeySet],
  );

  const regularActiveCount = useMemo(
    () => (regular === "selected" ? sumActiveCounts(selectedRegularPairs, countsByKey, orgSummary !== null) : 0),
    [regular, selectedRegularPairs, countsByKey, orgSummary],
  );
  const officerActiveCount = useMemo(
    () => (officer === "selected" ? sumActiveCounts(selectedOfficerPairs, countsByKey, orgSummary !== null) : null),
    [officer, selectedOfficerPairs, countsByKey, orgSummary],
  );

  useEffect(() => {
    onSelectionChange?.({
      regularMode: regular,
      officerMode: officer,
      regularPairs: regular === "selected" ? selectedRegularPairs : [],
      officerPairs: officer === "selected" ? selectedOfficerPairs : [],
      regularActiveCount,
      officerActiveCount,
    });
  }, [onSelectionChange, regular, officer, selectedRegularPairs, selectedOfficerPairs, regularActiveCount, officerActiveCount]);

  function toggleCategoryPair(category: "regular" | "officer", key: string) {
    const setKeys = category === "regular" ? setRegularKeys : setOfficerKeys;
    setKeys(prev => (prev.includes(key) ? prev.filter(k => k !== key) : [...prev, key]));
  }

  function setGroupSelection(category: "regular" | "officer", items: Pair[], select: boolean) {
    const setKeys = category === "regular" ? setRegularKeys : setOfficerKeys;
    const itemKeys = items.map(p => formatPairs([p]));
    setKeys(prev => {
      const next = new Set(prev);
      for (const k of itemKeys) {
        if (select) next.add(k);
        else next.delete(k);
      }
      return Array.from(next);
    });
  }

  function renderPairGroups(category: "regular" | "officer") {
    const activeSet = category === "regular" ? regularKeySet : officerKeySet;
    if (population.length === 0) {
      return <p className="text-sm text-dash-muted">No eligible population pairs configured.</p>;
    }
    return (
      <div className="space-y-2.5">
        {grouped.map(({ program, items }) => {
          const selectedInGroup = items.filter(p => activeSet.has(formatPairs([p]))).length;
          const allSelected = selectedInGroup === items.length;
          const groupActive = orgSummary
            ? items.reduce((sum, p) => sum + (countsByKey.get(pairId(p)) ?? 0), 0)
            : null;
          return (
            <div key={program} className="space-y-2 rounded-lg border border-dash-border bg-dash-surface p-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <p className="text-xs font-semibold uppercase tracking-wide text-foreground">{program}</p>
                  <Badge variant={selectedInGroup > 0 ? "primary" : "default"}>
                    {selectedInGroup}/{items.length}
                  </Badge>
                  {groupActive !== null && (
                    <span className="text-xs tabular-nums text-dash-muted">
                      {groupActive.toLocaleString()} active {groupActive === 1 ? "student" : "students"}
                    </span>
                  )}
                </div>
                <div className="flex items-center gap-1">
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    disabled={allSelected}
                    aria-label={category === "regular" ? `Select all ${program}` : `Select all ${program} for officers`}
                    onClick={() => setGroupSelection(category, items, true)}
                  >
                    Select all
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    disabled={selectedInGroup === 0}
                    aria-label={category === "regular" ? `Clear ${program}` : `Clear ${program} for officers`}
                    onClick={() => setGroupSelection(category, items, false)}
                  >
                    Clear
                  </Button>
                </div>
              </div>
              <div className="flex flex-wrap gap-2">
                {items.map(pair => {
                  const key = formatPairs([pair]);
                  const checked = activeSet.has(key);
                  const count = countsByKey.get(pairId(pair));
                  return (
                    <label
                      key={key}
                      className={`inline-flex cursor-pointer items-center gap-2 rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors ${
                        checked
                          ? "border-dash-focus bg-dash-brand-soft/60 text-foreground"
                          : "border-dash-border bg-dash-surface text-foreground hover:bg-dash-elevated"
                      }`}
                    >
                      <input
                        type="checkbox"
                        name={category + "_pairs"}
                        value={key}
                        className="accent-dash-primary"
                        aria-label={`${pair.program_code} Year ${pair.year_level}`}
                        checked={checked}
                        onChange={() => toggleCategoryPair(category, key)}
                      />
                      <span>Year {pair.year_level}</span>
                      {count !== undefined && (
                        count === 0
                          ? <Badge variant="warning">0 active</Badge>
                          : <span className="tabular-nums text-dash-muted">({count.toLocaleString()})</span>
                      )}
                    </label>
                  );
                })}
              </div>
            </div>
          );
        })}
      </div>
    );
  }

  const officerBadge = officer === "disabled"
    ? "Disabled"
    : officer === "all_eligible"
      ? "All eligible officers"
      : `${selectedOfficerPairs.length} ${selectedOfficerPairs.length === 1 ? "group" : "groups"} selected`;

  return (
    <fieldset className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <legend className="text-sm font-semibold text-foreground">Attendance audience</legend>
        {orgSummary && (
          <Badge variant="info">
            {orgSummary.active_student_count.toLocaleString()} active {orgSummary.active_student_count === 1 ? "student" : "students"} in roster
          </Badge>
        )}
      </div>
      <p className="text-sm text-dash-muted">
        Choose program and year groups from this organization&apos;s authorized roster. Active counts reflect the current roster; the Backend verifies exact participants and officer classifications when you preview and freeze the roster.
      </p>

      <fieldset className="space-y-3 rounded-xl border border-dash-border bg-dash-elevated/30 p-3.5">
        <legend className="px-1 text-sm font-semibold text-foreground">Regular students</legend>
        <label className="block text-sm font-medium text-foreground">
          Regular student audience mode
          <select
            name="regular_mode"
            value={regular}
            className={`${field} mt-1`}
            onChange={e => {
              const next = e.target.value;
              if (next === "selected" || next === "disabled") setRegular(next);
            }}
          >
            <option value="disabled">Disabled</option>
            <option value="selected">Selected program/year pairs</option>
          </select>
        </label>
        {regular === "selected" && renderPairGroups("regular")}
      </fieldset>

      <details
        open={value !== undefined && value.officer.mode !== "disabled"}
        className="rounded-xl border border-dash-border bg-dash-elevated/20 px-3.5 py-2.5"
      >
        <summary className="dash-focus flex min-h-10 cursor-pointer list-none items-center justify-between gap-2 text-sm font-semibold text-foreground">
          <span>Officer audience</span>
          <Badge variant={officer === "disabled" ? "default" : "primary"}>{officerBadge}</Badge>
        </summary>
        <fieldset className="mt-3 space-y-3 border-t border-dash-border pt-3">
          <legend className="sr-only">Officer audience</legend>
          <p className="text-xs text-dash-muted">
            Optional. Owning-organization active officers are classified by the Backend, never by this form.
          </p>
          <label className="block text-sm font-medium text-foreground">
            Officer audience mode
            <select
              name="officer_mode"
              value={officer}
              className={`${field} mt-1`}
              onChange={e => {
                const next = e.target.value;
                if (next === "selected" || next === "disabled" || next === "all_eligible") setOfficer(next);
              }}
            >
              <option value="disabled">Disabled</option>
              <option value="selected">Selected program/year pairs</option>
              <option value="all_eligible">All eligible officers within population</option>
            </select>
          </label>
          {officer === "selected" && renderPairGroups("officer")}
        </fieldset>
      </details>
    </fieldset>
  );
}

export function ObligationRuleFields({ value }: { value?: Rules }) {
  return (
    <fieldset className="space-y-3">
      <legend className="text-sm font-semibold text-foreground">Checkpoint obligations</legend>
      <div className="grid gap-3 sm:grid-cols-2">
        {(["regular", "officer"] as const).map(category => (
          <label key={category} className="block text-sm font-medium capitalize text-foreground">
            {category} requirement
            <select name={category + "_required"} defaultValue={String(value?.[category + "_required" as keyof Rules] ?? false)} className={`${field} mt-1`}>
              <option value="false">Optional</option>
              <option value="true">Required</option>
            </select>
          </label>
        ))}
      </div>
      <details className="rounded-lg border border-dash-border bg-dash-elevated/20 px-3 py-2">
        <summary className="dash-focus flex min-h-9 cursor-pointer items-center justify-between gap-2 text-xs font-medium text-dash-muted">
          <span>Monetary assessment rates (deferred from MVP)</span>
        </summary>
        <div className="mt-3 space-y-3 border-t border-dash-border pt-3">
          <div className="grid gap-3 sm:grid-cols-2">
            {(["regular", "officer"] as const).map(category => (
              <label key={category} className="block text-sm font-medium capitalize text-foreground">
                {category} rate (centavos)
                <input
                  name={category + "_rate_centavos"}
                  type="text"
                  inputMode="numeric"
                  pattern="0|[1-9][0-9]{0,6}"
                  maxLength={7}
                  required
                  defaultValue={String(value?.[category + "_rate_centavos" as keyof Rules] ?? 0)}
                  className={`${field} mt-1`}
                />
              </label>
            ))}
          </div>
          <p className="text-xs text-dash-muted">
            Integer centavos only, 0–1,000,000 (₱0.00–₱10,000.00). 100 centavos = ₱1.00. Optional must be zero; required zero is valid.
          </p>
        </div>
      </details>
    </fieldset>
  );
}

export function RuleSummary({ point }: { point: Rules }) {
  return (
    <p className="text-sm text-dash-muted">
      Regular: {point.regular_required ? "required" : "optional"} · {formatCentavos(point.regular_rate_centavos)} ({point.regular_rate_centavos} centavos);{" "}
      Officer: {point.officer_required ? "required" : "optional"} · {formatCentavos(point.officer_rate_centavos)} ({point.officer_rate_centavos} centavos).
    </p>
  );
}

export function AudienceSummary({ value }: { value: Audience }) {
  return (
    <div className="space-y-1 text-sm text-dash-muted">
      {(["regular", "officer"] as const).map(category => (
        <p key={category} className="break-words">
          <span className="font-semibold capitalize text-foreground">{category}: </span>
          {value[category].mode === "disabled"
            ? "Disabled"
            : value[category].mode === "all_eligible"
              ? "All eligible officers within population"
              : value[category].pairs.map(pair => pair.program_code + " Year " + pair.year_level).join("; ")}
        </p>
      ))}
    </div>
  );
}
