/**
 * One filled-in "Driver's Daily Log", modelled on the FMCSA paper form.
 * The same node renders on screen and feeds the PDF, so it sticks to plain SVG
 * and to what the PDF's built-in fonts can draw: Latin-1, weight 400 or 700.
 */

import { forwardRef } from "react";
import { GRID, ROWS, SHEET, xForMinute, type DaySheet, type LogDetails } from "./logSheet";

const PEN = "#1D4ED8"; // what the driver fills in
const RULE = "#64748B";
const FAINT = "#CBD5E1";
const TEXT = "#0F172A";
const MUTED = "#475569";

const SANS = "Inter, Helvetica, sans-serif";
const MONO = "'JetBrains Mono', Courier, monospace";

const LEFT = SHEET.margin;
const RIGHT = SHEET.w - SHEET.margin;

const hours = (n: number) => String(Math.round(n * 100) / 100);

/** A ruled line with the entry written on it and a caption underneath. */
function Entry({ x, y, w, value, caption }: {
  x: number;
  y: number;
  w: number;
  value: string;
  caption: string;
}) {
  // Keep long entries on their own line instead of running into the next one.
  const maxChars = Math.floor(w / 7);
  const text = value.length > maxChars ? `${value.slice(0, maxChars - 3)}...` : value;
  return (
    <g fontFamily={SANS}>
      <text x={x + 4} y={y - 5} fontSize={13} fontWeight={700} fill={PEN}>{text}</text>
      <line x1={x} y1={y} x2={x + w} y2={y} stroke={RULE} strokeWidth={0.8} />
      <text x={x + 4} y={y + 12} fontSize={9} fill={MUTED}>{caption}</text>
    </g>
  );
}

type Props = { sheet: DaySheet; details: LogDetails; timezone: string };

export const LogSheetSVG = forwardRef<SVGSVGElement, Props>(function LogSheetSVG(
  { sheet, details, timezone },
  ref
) {
  const [year, month, day] = sheet.date.split("-");
  const balanced = Math.abs(sheet.totals.total - 24) < 0.005;

  return (
    <svg
      ref={ref}
      viewBox={`0 0 ${SHEET.w} ${SHEET.h}`}
      xmlns="http://www.w3.org/2000/svg"
      style={{ width: "100%", height: "auto", display: "block", background: "#fff" }}
      role="img"
      aria-label={
        `Driver's daily log for ${sheet.date}, ${sheet.from} to ${sheet.to}. ` +
        `${hours(sheet.miles)} miles. Off duty ${hours(sheet.totals.off)} hours, ` +
        `sleeper berth ${hours(sheet.totals.sleeper)}, driving ${hours(sheet.totals.driving)}, ` +
        `on duty not driving ${hours(sheet.totals.onDuty)}.`
      }
    >
      <rect width={SHEET.w} height={SHEET.h} fill="#fff" />

      {/* Title, date */}
      <text x={LEFT} y={56} fontFamily={SANS} fontSize={28} fontWeight={700} fill={TEXT}>
        Driver&#39;s Daily Log
      </text>
      <text x={LEFT} y={74} fontFamily={SANS} fontSize={11} fill={MUTED}>
        24 hours, midnight to midnight. Day {sheet.dayIndex} of this trip.
      </text>
      {[
        { x: 430, value: month, caption: "(month)" },
        { x: 510, value: day, caption: "(day)" },
        { x: 590, value: year, caption: "(year)" },
      ].map((part) => (
        <g key={part.caption} textAnchor="middle">
          <text x={part.x} y={52} fontFamily={MONO} fontSize={20} fontWeight={700} fill={PEN}>{part.value}</text>
          <line x1={part.x - 32} y1={58} x2={part.x + 32} y2={58} stroke={RULE} strokeWidth={0.8} />
          <text x={part.x} y={71} fontFamily={SANS} fontSize={9} fill={MUTED}>{part.caption}</text>
        </g>
      ))}
      <g fontFamily={SANS} fontSize={10} fill={MUTED} textAnchor="end">
        <text x={RIGHT} y={50}>Original: file at home terminal.</text>
        <text x={RIGHT} y={64}>Duplicate: driver keeps for 8 days.</text>
      </g>

      {/* Route, miles, carrier */}
      <Entry x={LEFT} y={112} w={350} value={sheet.from} caption="From" />
      <Entry x={410} y={112} w={350} value={sheet.to} caption="To" />
      <Entry x={780} y={112} w={180} value={hours(sheet.miles)} caption="Total miles driving today" />
      <Entry x={980} y={112} w={RIGHT - 980} value={hours(sheet.miles)} caption="Total mileage today" />

      <Entry x={LEFT} y={156} w={350} value={details.carrier} caption="Name of carrier" />
      <Entry x={410} y={156} w={350} value={details.mainOffice} caption="Main office address" />
      <Entry x={780} y={156} w={RIGHT - 780} value={details.homeTerminal} caption="Home terminal address" />

      <Entry x={LEFT} y={200} w={350} value={details.vehicle} caption="Truck/tractor and trailer numbers or plates" />
      <Entry x={410} y={200} w={350} value={details.shippingDoc} caption="Shipping document or manifest no." />
      <Entry x={780} y={200} w={RIGHT - 780} value={details.shipper} caption="Shipper and commodity" />

      {/* Hour band */}
      <rect x={GRID.x - 14} y={GRID.y - 26} width={GRID.width + GRID.totalW + 14} height={26} fill={TEXT} />
      {Array.from({ length: 25 }, (_, h) => (
        <text
          key={h}
          x={xForMinute(h * 60)}
          y={GRID.y - 9}
          fontFamily={SANS}
          fontSize={h % 12 === 0 ? 10 : 11}
          fontWeight={700}
          fill="#fff"
          textAnchor="middle"
        >
          {h % 24 === 0 ? "Mid." : h === 12 ? "Noon" : h % 12}
        </text>
      ))}
      <text x={GRID.right + GRID.totalW / 2 + 8} y={GRID.y - 9} fontFamily={SANS} fontSize={10} fontWeight={700} fill="#fff" textAnchor="middle">
        Total
      </text>

      {/* Rows with quarter-hour ticks, like the paper form */}
      {ROWS.map((row, i) => {
        const top = GRID.y + i * GRID.rowH;
        const middle = top + GRID.rowH / 2;
        return (
          <g key={row.status}>
            <text x={GRID.x - 10} y={row.sub ? middle : middle + 4} fontFamily={SANS} fontSize={12} fontWeight={700} fill={TEXT} textAnchor="end">
              {row.label}
            </text>
            {row.sub && (
              <text x={GRID.x - 10} y={middle + 12} fontFamily={SANS} fontSize={10} fill={MUTED} textAnchor="end">
                {row.sub}
              </text>
            )}
            {Array.from({ length: 24 * 4 }, (_, q) => {
              if (q % 4 === 0) return null;
              const x = xForMinute(q * 15);
              const length = q % 2 === 0 ? GRID.rowH * 0.55 : GRID.rowH * 0.32;
              return <line key={q} x1={x} y1={top} x2={x} y2={top + length} stroke={FAINT} strokeWidth={0.9} />;
            })}
            <line x1={GRID.x} y1={top} x2={GRID.right + GRID.totalW} y2={top} stroke={RULE} strokeWidth={0.9} />
            <text x={GRID.right + GRID.totalW / 2} y={middle + 5} fontFamily={MONO} fontSize={15} fontWeight={700} fill={PEN} textAnchor="middle">
              {hours(sheet.totals[row.total])}
            </text>
          </g>
        );
      })}
      {Array.from({ length: 25 }, (_, h) => (
        <line key={h} x1={xForMinute(h * 60)} y1={GRID.y} x2={xForMinute(h * 60)} y2={GRID.bottom} stroke={RULE} strokeWidth={h % 12 === 0 ? 1.5 : 0.8} />
      ))}
      <line x1={GRID.x} y1={GRID.bottom} x2={GRID.right + GRID.totalW} y2={GRID.bottom} stroke={RULE} strokeWidth={1.5} />
      <line x1={GRID.right + GRID.totalW} y1={GRID.y} x2={GRID.right + GRID.totalW} y2={GRID.bottom} stroke={RULE} strokeWidth={0.9} />
      <text x={GRID.right + GRID.totalW / 2} y={GRID.bottom + 20} fontFamily={MONO} fontSize={15} fontWeight={700} fill={balanced ? PEN : "#B91C1C"} textAnchor="middle">
        {hours(sheet.totals.total)}
      </text>
      <line x1={GRID.right + 12} y1={GRID.bottom + 26} x2={GRID.right + GRID.totalW - 12} y2={GRID.bottom + 26} stroke={RULE} strokeWidth={0.8} />
      <line x1={GRID.right + 12} y1={GRID.bottom + 29} x2={GRID.right + GRID.totalW - 12} y2={GRID.bottom + 29} stroke={RULE} strokeWidth={0.8} />

      {/* The duty line */}
      <path d={sheet.dutyPath} fill="none" stroke={PEN} strokeWidth={3} strokeLinejoin="round" strokeLinecap="round" />

      {/* Remarks */}
      <text x={LEFT} y={GRID.bottom + 26} fontFamily={SANS} fontSize={14} fontWeight={700} fill={TEXT}>
        Remarks
      </text>
      <line x1={LEFT} y1={GRID.bottom + 36} x2={LEFT} y2={612} stroke={TEXT} strokeWidth={2} />
      {sheet.remarks.map((r, i) => {
        const x = xForMinute(r.minute);
        const y = GRID.bottom + 24;
        return (
          <g key={i}>
            <polyline points={`${x},${GRID.bottom} ${x},${GRID.bottom + 8} ${r.labelX},${y}`} fill="none" stroke={PEN} strokeWidth={0.9} />
            <text x={r.labelX} y={y + 8} fontFamily={SANS} fontSize={Math.min(11, (11 * 42) / r.text.length)} fill={PEN} transform={`rotate(58 ${r.labelX} ${y + 8})`}>
              {r.text.length > 60 ? `${r.text.slice(0, 57)}...` : r.text}
            </text>
          </g>
        );
      })}
      <text x={LEFT + 12} y={612} fontFamily={SANS} fontSize={9.5} fill={MUTED}>
        Place where each change of duty occurred. All times {timezone} (home terminal).
      </text>

      {/* Certification */}
      <Entry x={LEFT} y={656} w={540} value="" caption={`Driver's signature: I certify these entries are true and correct${details.driver ? ` (${details.driver})` : ""}`} />
      <Entry x={600} y={656} w={270} value={details.driver} caption="Driver's name" />
      <Entry x={890} y={656} w={RIGHT - 890} value={details.coDriver} caption="Name of co-driver" />

      {/* Recap */}
      <rect x={LEFT} y={690} width={RIGHT - LEFT} height={76} fill="none" stroke={TEXT} strokeWidth={1.4} />
      <text x={LEFT + 14} y={714} fontFamily={SANS} fontSize={13} fontWeight={700} fill={TEXT}>Recap: 70 hour / 8 day</text>
      <text x={LEFT + 14} y={732} fontFamily={SANS} fontSize={10} fill={MUTED}>Complete at end of day</text>
      <text x={LEFT + 14} y={752} fontFamily={SANS} fontSize={9} fill={MUTED}>34 consecutive hours off gives you 70 again</text>
      {[
        { x: 330, value: sheet.recap.onDutyToday, caption: "On duty today (lines 3 and 4)" },
        { x: 590, value: sheet.recap.cycleUsed, caption: "A. On duty in current cycle, incl. today" },
        { x: 880, value: sheet.recap.availableTomorrow, caption: "B. Hours available tomorrow (70 minus A)" },
      ].map((cell) => (
        <g key={cell.caption}>
          <line x1={cell.x - 16} y1={690} x2={cell.x - 16} y2={766} stroke={FAINT} strokeWidth={1} />
          <text x={cell.x} y={726} fontFamily={MONO} fontSize={22} fontWeight={700} fill={PEN}>{hours(cell.value)}</text>
          <text x={cell.x} y={750} fontFamily={SANS} fontSize={10.5} fill={MUTED}>{cell.caption}</text>
        </g>
      ))}
    </svg>
  );
});
