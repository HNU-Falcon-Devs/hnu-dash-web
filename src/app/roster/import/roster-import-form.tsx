"use client";

import { useLayoutEffect, useRef, useState } from "react";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { type ImportState } from "./actions";
import { MAX_CSV_BYTES, parseRosterCsv, type StudentRow, type RosterPreview } from "./roster-csv";
import {
  clearUnconfirmedImportHold,
  executeProtectedRosterImport,
  getImportLifecycleRecord,
  useImportLifecycle,
} from "./roster-import-lifecycle";

const initial: ImportState = { status: "idle", message: "" };

function ImportSubmission({
  rows,
  expectedActor,
  state,
  isBlocked,
  onSubmitForm,
}: {
  rows: StudentRow[];
  expectedActor: string;
  state: ImportState;
  isBlocked: boolean;
  onSubmitForm: (formData: FormData) => void;
}) {
  const isUnconfirmed = state.status === "unconfirmed";
  const isSuccess = state.status === "success";
  const disabled = isSuccess || isUnconfirmed || isBlocked;
  return (
    <form
      aria-label="Confirm roster import"
      className="space-y-4"
      onSubmit={event => {
        event.preventDefault();
        if (disabled) return;
        onSubmitForm(new FormData(event.currentTarget));
      }}
    >
      <input type="hidden" name="expected_actor" value={expectedActor} readOnly />
      <input type="hidden" name="rows" value={JSON.stringify(rows)} readOnly />
      <p className="text-sm text-dash-muted leading-relaxed">
        Importing an existing student ID <strong className="text-foreground">updates that student&apos;s name, program, and year level</strong>.
        The authoritative email may be added but cannot replace an existing different email. This does not bind accounts, activate students, or delete omitted records. Use synthetic data unless the owner has approved a closed-alpha import for consenting participants.
      </p>
      <label className="flex items-start gap-2.5 text-sm">
        <input type="checkbox" name="confirm_import" value="yes" required
          disabled={disabled}
          className="mt-1 accent-dash-primary" />
        I have reviewed the preview and authorize importing or updating these {rows.length} records.
      </label>
      {state.message && (
        <p role={isSuccess ? "status" : "alert"} aria-live="polite"
          className={isSuccess
            ? "rounded-lg border border-dash-success-fg/25 bg-dash-success-bg px-3.5 py-2.5 text-sm text-dash-success-fg"
            : isUnconfirmed
              ? "rounded-lg border border-dash-warning-fg/30 bg-dash-warning-bg px-3.5 py-2.5 text-sm text-dash-warning-fg"
              : "rounded-lg border border-dash-error-fg/25 bg-dash-error-bg px-3.5 py-2.5 text-sm text-dash-error-fg"}>
          {state.message}
        </p>
      )}
      <div className="flex flex-wrap items-center gap-3">
        <Button type="submit" disabled={disabled}>
          {isSuccess ? "Import confirmed" : isUnconfirmed ? "Import unconfirmed" : `Import ${rows.length} records`}
        </Button>
      </div>
      {isSuccess && (
        <p className="text-sm text-dash-muted">
          <Link href="/organizations" className="dash-focus font-semibold text-dash-brand-text underline underline-offset-2">Choose an organization</Link>
          {" "}to review its academic population. You can reuse this import across organizations.
        </p>
      )}
    </form>
  );
}

export function RosterImportForm({
  expectedActor,
  onImported,
  onVerifyRequested,
}: {
  expectedActor: string;
  onImported?: (count: number) => void;
  onVerifyRequested?: () => void;
}) {
  const [preview, setPreview] = useState<RosterPreview | null>(null);
  const [fileName, setFileName] = useState("");
  const [version, setVersion] = useState(0);
  const [submissionState, setSubmissionState] = useState<ImportState>(initial);
  const [ackReconciled, setAckReconciled] = useState(false);

  const lifecycle = useImportLifecycle(expectedActor);
  const liveRef = useRef(true);
  const currentActorRef = useRef(expectedActor);
  const sequence = useRef(0);

  useLayoutEffect(() => {
    liveRef.current = true;
    currentActorRef.current = expectedActor;
    return () => {
      liveRef.current = false;
    };
  }, [expectedActor]);

  function handleClearUnconfirmedHold() {
    if (!ackReconciled) return;
    if (!clearUnconfirmedImportHold(expectedActor)) return;
    setAckReconciled(false);
    setSubmissionState(initial);
    sequence.current += 1;
    setVersion(sequence.current);
    setPreview(null);
    setFileName("");
  }

  function handleSubmitForm(formData: FormData) {
    if (submissionState.status === "success" || submissionState.status === "unconfirmed") {
      return;
    }
    const submittedActor = expectedActor;
    const batchSize = preview?.rows.length ?? 0;
    const prior = submissionState;

    void executeProtectedRosterImport(submittedActor, batchSize, prior, formData).then(result => {
      if (!liveRef.current || currentActorRef.current !== submittedActor) return;
      setSubmissionState(result);
      if (result.status === "success") {
        onImported?.(result.importedCount ?? batchSize);
      }
    });
  }

  async function readFile(file?: File) {
    if (getImportLifecycleRecord(expectedActor) !== null) return;
    const next = ++sequence.current;
    setVersion(next);
    setSubmissionState(initial);
    setPreview(null);
    setFileName(file?.name ?? "");
    if (!file) return;
    if (file.size > MAX_CSV_BYTES) {
      setPreview({ rows: [], validCount: 0, errors: ["File exceeds the 1 MB import preview limit."] });
      return;
    }
    try {
      const content = await file.text();
      if (next !== sequence.current || getImportLifecycleRecord(expectedActor) !== null) return;
      setPreview(parseRosterCsv(content));
    } catch {
      if (next === sequence.current && getImportLifecycleRecord(expectedActor) === null) {
        setPreview({ rows: [], validCount: 0, errors: ["Could not read the selected CSV file."] });
      }
    }
  }

  if (lifecycle?.phase === "pending") {
    return (
      <div className="space-y-4" aria-label="Import in progress">
        <div role="status" aria-live="polite" className="space-y-2 rounded-xl border border-dash-info-fg/25 bg-dash-info-bg p-4 text-sm text-dash-info-fg">
          <p className="font-semibold">Import request in flight</p>
          <p>{lifecycle.message}</p>
          <p className="text-xs">
            Pending batch: {lifecycle.batchSize} {lifecycle.batchSize === 1 ? "record" : "records"} · Started {lifecycle.recordedAt}
          </p>
        </div>
        <Button type="button" isLoading disabled>
          Importing {lifecycle.batchSize} {lifecycle.batchSize === 1 ? "record" : "records"}…
        </Button>
      </div>
    );
  }

  if (lifecycle?.phase === "unconfirmed") {
    return (
      <div className="space-y-4" aria-label="Unconfirmed import recovery">
        <div role="alert" className="space-y-2 rounded-xl border border-dash-warning-fg/30 bg-dash-warning-bg p-4 text-sm text-dash-warning-fg">
          <p className="font-semibold">Previous import outcome is unconfirmed</p>
          <p>{lifecycle.message}</p>
          <p className="text-xs">
            Pending batch: {lifecycle.batchSize} {lifecycle.batchSize === 1 ? "record" : "records"} · Recorded {lifecycle.recordedAt}
          </p>
        </div>

        <p className="text-sm leading-relaxed text-dash-muted">
          Do <strong className="text-foreground">not</strong> automatically replay or upload another CSV while this outcome is unresolved.
          The institutional directory omits raw institutional emails and cannot prove whether every row (including email updates) committed.
          A directory refresh is read-only and does not complete reconciliation.
        </p>

        <div className="flex flex-wrap items-center gap-3">
          <Button type="button" disabled>
            Import unconfirmed
          </Button>
          {onVerifyRequested && (
            <Button type="button" variant="outline" onClick={onVerifyRequested}>
              Refresh directory (read-only)
            </Button>
          )}
        </div>

        <div className="space-y-3 rounded-lg border border-dash-border bg-dash-elevated/40 p-4 text-sm">
          <p className="font-semibold text-foreground">Manual administrator resolution required</p>
          <p className="text-xs leading-relaxed text-dash-muted">
            Verify the actual committed state directly in the Backend with an authorized platform administrator before clearing this hold.
          </p>
          <label className="flex items-start gap-2.5 text-sm text-foreground">
            <input
              type="checkbox"
              checked={ackReconciled}
              onChange={e => setAckReconciled(e.target.checked)}
              className="mt-1 accent-dash-primary"
            />
            I confirmed with an authorized administrator that the previous unconfirmed import batch has been reconciled in the Backend.
          </label>
          <Button type="button" variant="outline" size="sm" disabled={!ackReconciled} onClick={handleClearUnconfirmedHold}>
            Clear unconfirmed hold
          </Button>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-5">
      <div>
        <label htmlFor="roster-csv" className="mb-1.5 block text-sm font-medium text-foreground">Student roster CSV</label>
        <input id="roster-csv" type="file" accept=".csv,text/csv"
          onChange={event => void readFile(event.currentTarget.files?.[0])}
          className="dash-focus block w-full rounded-lg border border-dash-control bg-dash-surface px-3 py-2 text-sm text-foreground disabled:cursor-not-allowed disabled:opacity-60 file:mr-3 file:rounded-md file:border-0 file:bg-dash-brand-soft file:px-3 file:py-1.5 file:text-xs file:font-semibold file:text-dash-brand-text hover:file:brightness-95" />
        <p className="mt-2 text-xs text-dash-muted">
          Columns in exact order: <code>student_id,full_name,program_code,year_level,institutional_email</code>.
          Up to 1,000 records. The CSV stays in this browser until you confirm import.
          {" "}<a className="dash-focus font-semibold text-dash-brand-text underline underline-offset-2" href="/roster-template.csv" download>Download CSV template</a>.
        </p>
      </div>
      {preview && (
        <div className="space-y-4">
          <p role="status" className="text-sm font-medium text-foreground">
            {fileName}: {preview.validCount} valid records
            {preview.errors.length ? " — import blocked" : " — ready for review"}
          </p>
          {preview.errors.length > 0 && (
            <div role="alert" className="rounded-lg border border-dash-error-fg/25 bg-dash-error-bg p-4 text-sm text-dash-error-fg">
              <p className="font-semibold">Correct the CSV before importing:</p>
              <ul className="mt-2 list-disc space-y-1 pl-5">
                {preview.errors.map((error, index) => <li key={index}>{error}</li>)}
              </ul>
            </div>
          )}
          {preview.rows.length > 0 && (
            <div>
              <h3 className="mb-2 text-sm font-semibold">Record preview ({preview.rows.length} valid rows)</h3>
              <div className="max-h-80 overflow-auto rounded-lg border border-dash-border">
                <table className="w-full min-w-[48rem] text-left text-xs sm:text-sm">
                  <thead className="sticky top-0 bg-dash-elevated text-dash-muted">
                    <tr>
                      <th scope="col" className="px-3 py-2 font-semibold">Student ID</th>
                      <th scope="col" className="px-3 py-2 font-semibold">Full name</th>
                      <th scope="col" className="px-3 py-2 font-semibold">Program</th>
                      <th scope="col" className="px-3 py-2 font-semibold">Year</th>
                      <th scope="col" className="px-3 py-2 font-semibold">Institutional email</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-dash-border bg-dash-surface">
                    {preview.rows.map(row => (
                      <tr key={row.student_id}>
                        <td className="px-3 py-2 font-mono">{row.student_id}</td>
                        <td className="px-3 py-2 whitespace-pre-wrap">{row.full_name}</td>
                        <td className="px-3 py-2">{row.program_code}</td>
                        <td className="px-3 py-2">{row.year_level}</td>
                        <td className="px-3 py-2 break-all">{row.institutional_email}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
          {preview.errors.length === 0 && preview.rows.length > 0 && (
            <ImportSubmission
              key={version}
              rows={preview.rows}
              expectedActor={expectedActor}
              state={submissionState}
              isBlocked={lifecycle !== null}
              onSubmitForm={handleSubmitForm}
            />
          )}
        </div>
      )}
    </div>
  );
}
