import { friendlyError } from "../../lib/errorMessage";
import { useState } from "react";
import { Download, Upload } from "lucide-react";
import { api } from "../../lib/api";

interface RowError {
  field: string;
  message: string;
  value?: string | number | boolean;
}
interface RowResult {
  row: number;
  title: string;
  success: boolean;
  errors?: RowError[];
  error?: string;
}
interface ImportResponse {
  message: string;
  created: number;
  failed: number;
  results: RowResult[];
}

/**
 * The one CSV import UI, used by both the admin and the seller panel.
 * Admin and seller CSV are the SAME format (see CSV_FORMAT.md): the template
 * is downloaded from the server (single source of truth for the columns) and
 * the file is uploaded as-is — all parsing and validation happens server-side.
 */
export default function CsvImportPanel({
  apiBase,
  onDone,
}: {
  apiBase: "/admin" | "/seller";
  onDone?: (created: number) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<ImportResponse | null>(null);
  const [fileError, setFileError] = useState("");

  const downloadTemplate = async () => {
    const res = await api.get(`${apiBase}/products/import-template.csv`, { responseType: "blob" });
    const url = window.URL.createObjectURL(new Blob([res.data], { type: "text/csv" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = "jp-best-in-town-product-template.csv";
    a.click();
    window.URL.revokeObjectURL(url);
  };

  const upload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    setBusy(true);
    setResult(null);
    setFileError("");
    try {
      const form = new FormData();
      form.append("file", file);
      const res = await api.post<ImportResponse>(`${apiBase}/products/import`, form);
      setResult(res.data);
      onDone?.(res.data.created);
    } catch (err: any) {
      setFileError(friendlyError(err, "Import failed"));
    } finally {
      setBusy(false);
    }
  };

  const failed = result?.results.filter((r) => !r.success) ?? [];

  return (
    <div className="rounded-card border border-border bg-panel p-4">
      <h2 className="mb-1 font-body text-sm font-bold text-ink">Bulk import from CSV</h2>
      <p className="mb-3 font-body text-xs text-muted">
        One CSV format for everyone. Download the template, fill it in, and upload it.
        {apiBase === "/seller"
          ? " Each row becomes a product submitted for approval."
          : " Each row is published immediately."}
      </p>
      <button
        type="button"
        onClick={downloadTemplate}
        className="mb-3 flex items-center gap-2 rounded-md border border-ink/15 bg-white px-3 py-2 font-body text-xs font-semibold text-ink hover:border-pink/40"
      >
        <Download size={14} /> Download CSV template
      </button>
      <label className="flex w-fit cursor-pointer items-center gap-2 rounded-md bg-pink px-3 py-2 font-body text-xs font-semibold text-white">
        <Upload size={14} /> {busy ? "Importing..." : "Choose CSV file"}
        <input type="file" accept=".csv" onChange={upload} disabled={busy} className="hidden" />
      </label>

      {fileError && <p className="mt-3 font-body text-xs text-pink">{fileError}</p>}

      {result && (
        <div className="mt-3 font-body text-xs">
          <p className="font-semibold text-ink">{result.message}.</p>
          {failed.length > 0 && (
            <ul className="mt-2 space-y-2 text-pink">
              {failed.map((r) => (
                <li key={r.row}>
                  <span className="font-semibold">
                    Row {r.row}
                    {r.title ? ` (${r.title})` : ""}
                  </span>
                  <ul className="ml-3 list-disc">
                    {(r.errors?.length ? r.errors : [{ field: "", message: r.error || "Failed" }]).map((er, i) => (
                      <li key={i}>
                        {er.field ? `${er.field}: ` : ""}
                        {er.message}
                        {er.value !== undefined ? ` (value: ${er.value})` : ""}
                      </li>
                    ))}
                  </ul>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}
