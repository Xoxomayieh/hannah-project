/** Every day's log sheet in a dialog, with editable header details and PDF export. */

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import * as Dialog from "@radix-ui/react-dialog";
import { AlertTriangle, Download, Loader2, PenLine, X, ZoomIn, ZoomOut } from "lucide-react";
import type { TripPlan } from "@/lib/api";
import { useAppStore } from "@/lib/store";
import { formatDay, timezoneName } from "@/lib/time";
import { buildDaySheets, DETAIL_FIELDS, loadDetails, saveDetails, SHEET, xForMinute } from "./logSheet";
import { LogSheetSVG } from "./LogSheetSVG";

export default function LogSheetsDialog({ plan }: { plan: TripPlan }) {
  const { logsOpen, closeLogs } = useAppStore();
  return (
    <Dialog.Root open={logsOpen} onOpenChange={(open) => !open && closeLogs()}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-[60] bg-black/80 backdrop-blur-sm" />
        <Dialog.Content
          aria-describedby={undefined}
          className="fixed inset-2 z-[61] mx-auto flex max-w-6xl flex-col overflow-hidden rounded-xl border border-hairline bg-void shadow-2xl focus:outline-none sm:inset-6"
        >
          <Sheets plan={plan} />
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

function Sheets({ plan }: { plan: TripPlan }) {
  const sheets = useMemo(() => buildDaySheets(plan), [plan]);
  const { logDay, setLogDay, pdfRequest } = useAppStore();
  const active = Math.min(logDay, sheets.length - 1);

  const [details, setDetails] = useState(loadDetails);
  const [editing, setEditing] = useState(false);
  const [zoomed, setZoomed] = useState(false); // small screens only
  const scroller = useRef<HTMLDivElement>(null);
  const incomplete = DETAIL_FIELDS.some((f) => f.key !== "coDriver" && !details[f.key].trim());
  const [exporting, setExporting] = useState(false);
  const [failed, setFailed] = useState(false);
  const pages = useRef<(SVGSVGElement | null)[]>([]);
  const tabs = useRef<(HTMLButtonElement | null)[]>([]);

  const timezone = timezoneName(plan.timezone);

  const exportPdf = useCallback(async () => {
    setExporting(true);
    setFailed(false);
    try {
      const [{ jsPDF }, { svg2pdf }] = await Promise.all([import("jspdf"), import("svg2pdf.js")]);
      const doc = new jsPDF({ orientation: "landscape", unit: "pt", format: "letter" });
      const margin = 24;
      const width = doc.internal.pageSize.getWidth() - margin * 2;
      const height = (SHEET.h / SHEET.w) * width;
      const y = (doc.internal.pageSize.getHeight() - height) / 2;
      for (const [i, svg] of pages.current.slice(0, sheets.length).entries()) {
        if (!svg) continue;
        if (i > 0) doc.addPage();
        await svg2pdf(svg, doc, { x: margin, y, width, height });
      }
      doc.save(`haulr-logs-${sheets[0].date}.pdf`);
    } catch (err) {
      console.error("PDF export failed", err);
      setFailed(true);
    } finally {
      setExporting(false);
    }
  }, [sheets]);

  // Rig can ask for the download.
  const handled = useRef(0);
  useEffect(() => {
    if (pdfRequest > handled.current) {
      handled.current = pdfRequest;
      exportPdf();
    }
  }, [pdfRequest, exportPdf]);

  // Zooming in lands on the first change of duty, not on hours of sleep.
  useEffect(() => {
    const el = scroller.current;
    if (!zoomed || !el) return;
    const x = xForMinute(sheets[active].remarks[0]?.minute ?? 0) / SHEET.w;
    el.scrollLeft = x * el.scrollWidth - 100;
  }, [zoomed, active, sheets]);

  const onTabKey = (e: React.KeyboardEvent) => {
    const step = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
    if (!step) return;
    e.preventDefault();
    const next = (active + step + sheets.length) % sheets.length;
    setLogDay(next);
    tabs.current[next]?.focus();
  };

  return (
    <>
      <div className="flex shrink-0 flex-wrap items-center gap-x-4 gap-y-3 border-b border-hairline px-4 py-3 sm:px-6">
        <Dialog.Title className="order-1 w-[calc(100%-4rem)] text-xl sm:mr-auto sm:w-auto font-extrabold tracking-tight text-white">
          Daily log sheets
        </Dialog.Title>
        <button type="button" onClick={() => setEditing((v) => !v)} aria-expanded={editing} aria-controls="log-details" className="btn-quiet order-3">
          <PenLine size={15} /> Sheet details
        </button>
        <button type="button" onClick={exportPdf} disabled={exporting} className="btn-primary order-3">
          {exporting ? <Loader2 size={15} className="animate-spin" /> : <Download size={15} />}
          {exporting ? "Building PDF…" : "Download PDF"}
        </button>
        <Dialog.Close aria-label="Close log sheets" className="order-2 flex h-10 w-10 items-center justify-center rounded-lg text-gray sm:order-4 hover:bg-white/10 hover:text-white">
          <X size={18} />
        </Dialog.Close>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto px-4 py-4 sm:px-6">
        {failed && (
          <p role="alert" className="mb-4 flex items-center gap-2 rounded-lg border border-danger/40 bg-danger/10 px-4 py-3 text-sm text-red-300">
            <AlertTriangle size={16} /> The PDF couldn't be created. Try the download again.
          </p>
        )}

        {incomplete && !editing && (
          <p className="mb-4 flex flex-wrap items-center gap-x-3 gap-y-2 rounded-lg border border-warn/30 bg-warn/10 px-4 py-3 text-sm text-amber-200">
            <span className="min-w-[15rem] flex-1">
              Hours, miles and remarks are filled in. A legal log also needs your name, carrier, truck and shipping
              details, which only you know.
            </span>
            <button type="button" onClick={() => setEditing(true)} className="btn-quiet">Add details</button>
          </p>
        )}

        {editing && (
          <fieldset id="log-details" className="panel mb-4 grid gap-x-4 gap-y-3 p-4 sm:grid-cols-2 lg:grid-cols-4">
            <legend className="sr-only">Sheet details</legend>
            {DETAIL_FIELDS.map((f) => (
              <label key={f.key} className="block text-xs font-medium text-gray">
                {f.label}
                <input
                  value={details[f.key]}
                  maxLength={80}
                  placeholder={f.placeholder}
                  onChange={(e) => {
                    const next = { ...details, [f.key]: e.target.value };
                    setDetails(next);
                    saveDetails(next);
                  }}
                  className="mt-1 w-full rounded-md border border-hairline bg-black/40 px-3 py-2 text-sm text-white placeholder:text-gray-dim focus:border-green focus:outline-none"
                />
              </label>
            ))}
            <p className="text-xs text-gray-dim sm:col-span-2 lg:col-span-4">
              Saved in this browser only. Anything left blank prints as an empty line to fill in by hand.
            </p>
          </fieldset>
        )}

        <div role="tablist" aria-label="Log days" onKeyDown={onTabKey} className="mb-4 flex gap-2 overflow-x-auto pb-1">
          {sheets.map((s, i) => (
            <button
              key={s.date}
              ref={(el) => { tabs.current[i] = el; }}
              type="button"
              role="tab"
              aria-selected={i === active}
              aria-controls="log-sheet"
              tabIndex={i === active ? 0 : -1}
              onClick={() => setLogDay(i)}
              className={`shrink-0 rounded-lg border px-4 py-2 text-left transition-colors ${
                i === active
                  ? "border-green/60 bg-green/10 text-white"
                  : "border-hairline bg-panel text-gray hover:border-green/40 hover:text-white"
              }`}
            >
              <span className="block text-sm font-semibold">{formatDay(s.date)}</span>
              <span className="block font-mono text-xs text-gray">{Math.round(s.miles)} mi</span>
            </button>
          ))}
        </div>

        <button type="button" onClick={() => setZoomed((z) => !z)} className="btn-quiet mb-3 lg:hidden">
          {zoomed ? <ZoomOut size={15} /> : <ZoomIn size={15} />}
          {zoomed ? "Fit whole sheet" : "Zoom in"}
        </button>
        <div
          id="log-sheet"
          ref={scroller}
          role="tabpanel"
          aria-label={`Log sheet for ${formatDay(sheets[active].date)}`}
          tabIndex={0}
          className="overflow-x-auto rounded-md bg-white"
        >
          <div className={zoomed ? "min-w-[1000px] lg:min-w-0" : ""}>
            <LogSheetSVG sheet={sheets[active]} details={details} timezone={timezone} />
          </div>
        </div>
      </div>

      {/* Every page, off screen: the source for the PDF. */}
      <div aria-hidden className="pointer-events-none fixed left-[-99999px] top-0 w-[1200px]">
        {sheets.map((s, i) => (
          <LogSheetSVG
            key={s.date}
            ref={(el) => { pages.current[i] = el; }}
            sheet={s}
            details={details}
            timezone={timezone}
          />
        ))}
      </div>
    </>
  );
}
