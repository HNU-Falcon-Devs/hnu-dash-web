"use client";

import { useActionState, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { importRoster, type ImportState } from "./actions";
import { MAX_CSV_BYTES, parseRosterCsv, type StudentRow, type RosterPreview } from "./roster-csv";

const initial: ImportState = { status: "idle", message: "" };

function ImportSubmission({ rows, expectedActor, onImported, onVerifyRequested, onResetPreview }: {
  rows: StudentRow[];
  expectedActor: string;
  onImported?: (count: number) => void;
  onVerifyRequested?: () => void;
  onResetPreview?: () => void;
}) {
  const locked = useRef(false);
  const [ackVerified, setAckVerified] = useState(false);
  const [state, action, pending] = useActionState<ImportState, FormData>(async (prior, formData) => {
    if (locked.current || prior.status === "success" || prior.status === "unconfirmed") {
      return prior;
    }
    locked.current = true;
    try {
      return await importRoster(prior, formData);
    } catch {
      return {
        status: "unconfirmed",
        message: "Import outcome unconfirmed. The response was interrupted before confirmation. Refresh and verify the institutional roster before retrying.",
      };
    } finally {
      locked.current = false;
    }
  }, initial);
  const notified = useRef<ImportState | null>(null);
  useEffect(() => {
    if (state.status === "success" && notified.current !== state) {
      notified.current = state;
      onImported?.(state.importedCount ?? rows.length);
    }
  }, [state, onImported, rows.length]);
  const isUnconfirmed = state.status === "unconfirmed";
  const isSuccess = state.status === "success";
  return (
    <form action={action} aria-label="Confirm roster import" className="space-y-4">
      <input type="hidden" name="expected_actor" value={expectedActor} readOnly />
      <input type="hidden" name="rows" value={JSON.stringify(rows)} readOnly />
      <p className="text-sm text-dash-muted leading-relaxed">
        Importing an existing student ID <strong className="text-foreground">updates that student&apos;s name, program, and year level</strong>.
        The authoritative email may be added but cannot replace an existing different email. This does not bind accounts, activate students, or delete omitted records. Use synthetic data unless the owner has approved a closed-alpha import for consenting participants.
      </p>
      <label className="flex items-start gap-2.5 text-sm">
        <input type="checkbox" name="confirm_import" value="yes" required
          disabled={isSuccess || isUnconfirmed}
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
        <Button type="submit" disabled={isSuccess || isUnconfirmed} isLoading={pending}>
          {isSuccess ? "Import confirmed" : isUnconfirmed ? "Import unconfirmed" : `Import ${rows.length} records`}
        </Button>
        {isUnconfirmed && onVerifyRequested && (
          <Button type="button" variant="outline" onClick={onVerifyRequested}>
            Verify roster now
          </Button>
        )}
      </div>
      {isUnconfirmed && (
        <div className="space-y-3 rounded-lg border border-dash-warning-fg/25 bg-dash-warning-bg/50 p-3.5 text-sm text-foreground">
          <p>
            Do not automatically resubmit this CSV. Refresh and check the institutional student directory to confirm whether these records were already committed.
          </p>
          {onResetPreview && (
            <>
              <label className="flex items-start gap-2 text-xs">
                <input
                  type="checkbox"
                  checked={ackVerified}
                  onChange={e => setAckVerified(e.target.checked)}
                  className="mt-0.5 accent-dash-primary"
                />
                I checked the refreshed institutional roster and understand a new submission should only include records still needing import.
              </label>
              <Button type="button" variant="outline" size="sm" disabled={!ackVerified} onClick={onResetPreview}>
                Start a new import review
              </Button>
            </>
          )}
        </div>
      )}
      {isSuccess && (
        <p className="text-sm text-dash-muted">
          <Link href="/organizations" className="dash-focus font-semibold text-dash-brand-text underline underline-offset-2">Choose an organization</Link>
          {" "}to review its academic population. You can reuse this import across organizations.
        </p>
      )}
    </form>
  );
}

export function RosterImportForm({ expectedActor, onImported, onVerifyRequested }: {
  expectedActor: string;
  onImported?: (count: number) => void;
  onVerifyRequested?: () => void;
}) {
  const [preview, setPreview] = useState<RosterPreview | null>(null);
  const [fileName, setFileName] = useState("");
  const [version, setVersion] = useState(0);
  const sequence = useRef(0);

  async function readFile(file?: File) {
    const next = ++sequence.current;
    setVersion(next);
    setPreview(null);
    setFileName(file?.name ?? "");
    if (!file) return;
    if (file.size > MAX_CSV_BYTES) {
      setPreview({ rows: [], validCount: 0, errors: ["File exceeds the 1 MB import preview limit."] });
      return;
    }
    try {
      const content = await file.text();
      if (next !== sequence.current) return;
      setPreview(parseRosterCsv(content));
    } catch {
      if (next === sequence.current) {
        setPreview({ rows: [], validCount: 0, errors: ["Could not read the selected CSV file."] });
      }
    }
  }

  return (
    <div className="space-y-5">
      <div>
        <label htmlFor="roster-csv" className="mb-1.5 block text-sm font-medium text-foreground">Student roster CSV</label>
        <input id="roster-csv" type="file" accept=".csv,text/csv"
          onChange={event => void readFile(event.currentTarget.files?.[0])}
          className="dash-focus block w-full rounded-lg border border-dash-control bg-dash-surface px-3 py-2 text-sm text-foreground file:mr-3 file:rounded-md file:border-0 file:bg-dash-brand-soft file:px-3 file:py-1.5 file:text-xs file:font-semibold file:text-dash-brand-text hover:file:brightness-95" />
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
              onImported={onImported}
              onVerifyRequested={onVerifyRequested}
              onResetPreview={() => {
                sequence.current += 1;
                setVersion(sequence.current);
                setPreview(null);
                setFileName("");
              }}
            />
          )}
        </div>
      )}
    </div>
  );
}
