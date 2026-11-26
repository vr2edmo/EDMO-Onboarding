import { useId, useState } from 'react';
import type { UsageMonth } from '@tce/shared';
import { formatNumber } from '../../lib/format.ts';

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

function monthLabel(month: string): string {
  const [y, m] = month.split('-');
  return `${MONTHS[Number(m) - 1]} ${y!.slice(2)}`;
}

/**
 * One series of monthly totals as thin columns: brand hue, 4px rounded tops on a square
 * baseline, 2px gaps, recessive gridlines, a direct label on the peak, and a hover tooltip.
 */
export function MonthlyChart({ months, unit }: { months: UsageMonth[]; unit: string }) {
  const id = useId();
  const [hover, setHover] = useState<number | null>(null);
  if (months.length === 0) {
    return (
      <p className="py-6 text-center type-body-sm text-ink-tertiary">No usage recorded yet.</p>
    );
  }
  const width = 640;
  const height = 180;
  const pad = { top: 20, right: 8, bottom: 24, left: 44 };
  const plotW = width - pad.left - pad.right;
  const plotH = height - pad.top - pad.bottom;
  const max = Math.max(...months.map((m) => m.quantity), 1);
  const niceMax = niceCeil(max);
  const slot = plotW / months.length;
  const barW = Math.min(24, Math.max(6, slot - 2));
  const peak = months.reduce((best, m, i) => (m.quantity > months[best]!.quantity ? i : best), 0);
  const y = (v: number) => pad.top + plotH - (v / niceMax) * plotH;
  const ticks = [0, niceMax / 2, niceMax];

  return (
    <figure className="relative">
      <svg
        viewBox={`0 0 ${width} ${height}`}
        className="w-full"
        role="img"
        aria-labelledby={`${id}-title`}
      >
        <title id={`${id}-title`}>
          Monthly {unit}s: {months.map((m) => `${monthLabel(m.month)} ${m.quantity}`).join(', ')}
        </title>
        {ticks.map((t) => (
          <g key={t}>
            <line
              x1={pad.left}
              x2={width - pad.right}
              y1={y(t)}
              y2={y(t)}
              stroke="var(--color-line-subtle)"
              strokeWidth={1}
            />
            <text
              x={pad.left - 8}
              y={y(t) + 4}
              textAnchor="end"
              fontSize={11}
              fill="var(--color-ink-tertiary)"
            >
              {formatNumber(t)}
            </text>
          </g>
        ))}
        {months.map((m, i) => {
          const x = pad.left + i * slot + (slot - barW) / 2;
          const top = y(m.quantity);
          const h = Math.max(0, pad.top + plotH - top);
          const r = Math.min(4, h, barW / 2);
          const path =
            h === 0
              ? ''
              : `M${x},${pad.top + plotH} v${-(h - r)} a${r},${r} 0 0 1 ${r},${-r} h${barW - 2 * r} a${r},${r} 0 0 1 ${r},${r} v${h - r} z`;
          return (
            <g key={m.month} onMouseEnter={() => setHover(i)} onMouseLeave={() => setHover(null)}>
              <rect
                x={pad.left + i * slot}
                y={pad.top}
                width={slot}
                height={plotH}
                fill="transparent"
              />
              {path ? (
                <path
                  d={path}
                  fill="var(--color-brand)"
                  opacity={hover === null || hover === i ? 1 : 0.55}
                />
              ) : null}
              {i === peak && m.quantity > 0 ? (
                <text
                  x={x + barW / 2}
                  y={top - 6}
                  textAnchor="middle"
                  fontSize={11}
                  fontWeight={600}
                  fill="var(--color-ink-secondary)"
                >
                  {formatNumber(m.quantity)}
                </text>
              ) : null}
              <text
                x={x + barW / 2}
                y={height - 6}
                textAnchor="middle"
                fontSize={11}
                fill="var(--color-ink-tertiary)"
              >
                {monthLabel(m.month)}
              </text>
            </g>
          );
        })}
        <line
          x1={pad.left}
          x2={width - pad.right}
          y1={pad.top + plotH}
          y2={pad.top + plotH}
          stroke="var(--color-line)"
          strokeWidth={1}
        />
      </svg>
      {hover !== null ? (
        <div
          role="tooltip"
          className="pointer-events-none absolute top-0 rounded-md border border-line bg-surface px-2 py-1 shadow-raised type-body-sm text-ink"
          style={{
            left: `${((pad.left + hover * slot + slot / 2) / width) * 100}%`,
            transform: 'translateX(-50%)',
          }}
        >
          <span className="font-medium">{monthLabel(months[hover]!.month)}</span> ·{' '}
          {formatNumber(months[hover]!.quantity)} {unit}s
        </div>
      ) : null}
    </figure>
  );
}

function niceCeil(v: number): number {
  const exp = Math.pow(10, Math.floor(Math.log10(v)));
  const n = v / exp;
  const step = n <= 1 ? 1 : n <= 2 ? 2 : n <= 5 ? 5 : 10;
  return step * exp;
}
