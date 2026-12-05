import type { NetPart } from '@boxwright/engine';
import type { CrossoverPart, SystemResult } from '@boxwright/project';
import { fmt } from '../lib/format.ts';

/**
 * The whole passive crossover of one speaker in one drawing: the amplifier's
 * + and − on the left, one branch per way in parallel, with the usual symbols
 * (resistor zigzag, coil loops, capacitor plates), and each driver with its
 * polarity.
 */

const UNIT = { L: 'mH', C: 'uF', R: 'ohm' } as const;
const STEP = 76; // width of one rung
const ROW = 170; // height of one way
const LINE = 54; // signal line, from the row top (room for the labels above)
const RET = 148; // return line, from the row top

/** A part as a symbol 36 px long, centred on (x, y), horizontal or vertical. */
function Symbol({
  kind,
  x,
  y,
  vertical,
}: {
  kind: NetPart['kind'];
  x: number;
  y: number;
  vertical?: boolean;
}) {
  const rot = vertical ? `rotate(90 ${x} ${y})` : undefined;
  let d: string;
  if (kind === 'R') {
    // Zigzag.
    d = `M${x - 18} ${y} h4 l3 -6 l5 12 l5 -12 l5 12 l5 -12 l3 6 h4`;
  } else if (kind === 'L') {
    // Four loops.
    d = `M${x - 18} ${y} h2 a4 4 0 0 1 8 0 a4 4 0 0 1 8 0 a4 4 0 0 1 8 0 a4 4 0 0 1 8 0 h2`;
  } else {
    // Two plates.
    d = `M${x - 18} ${y} h15 M${x - 3} ${y - 9} v18 M${x + 3} ${y - 9} v18 M${x + 3} ${y} h15`;
  }
  return <path d={d} transform={rot} />;
}

function Label({
  x,
  y,
  text,
  anchor = 'middle',
}: {
  x: number;
  y: number;
  text: string;
  anchor?: 'middle' | 'start' | 'end';
}) {
  return (
    <text x={x} y={y} fontSize="10" textAnchor={anchor} fill="currentColor" stroke="none">
      {text}
    </text>
  );
}

export function CrossoverSchematic({ sys, parts }: { sys: SystemResult; parts: CrossoverPart[] }) {
  const refOf = (p: NetPart) => parts.find((x) => x.part === p)?.ref ?? '';
  const value = (p: NetPart) => fmt(p.value, UNIT[p.kind], 2);
  const ways = sys.ways.filter((w) => w.network);
  const rungs = Math.max(...ways.map((w) => w.network!.elements.length), 1);
  const width = 70 + rungs * STEP + 110;
  const height = ways.length * ROW + 10;
  const busX = 44;

  return (
    <svg
      className="schematic crossover-schematic"
      viewBox={`0 0 ${width} ${height}`}
      role="img"
      aria-label="Passive crossover schematic"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.3"
    >
      <Label x={6} y={LINE + 4} text="+" anchor="start" />
      <Label x={6} y={RET + 4} text="−" anchor="start" />
      <Label x={6} y={LINE - 12} text="Amp" anchor="start" />
      {/* Amplifier buses down to every way. */}
      <path d={`M14 ${LINE} H${busX} V${(ways.length - 1) * ROW + LINE}`} />
      <path d={`M14 ${RET} H${busX - 10} V${(ways.length - 1) * ROW + RET}`} />
      {ways.map((w, k) => {
        const top = k * ROW;
        const yS = top + LINE;
        const yR = top + RET;
        const els = w.network!.elements;
        const end = busX + els.length * STEP + 24;
        return (
          <g key={w.id}>
            <Label x={busX + 4} y={top + 12} text={w.label} anchor="start" />
            {k > 0 && (
              <>
                <circle cx={busX} cy={yS} r="2" fill="currentColor" />
                <circle cx={busX - 10} cy={yR} r="2" fill="currentColor" />
              </>
            )}
            {/* Return line. */}
            <path d={`M${busX - 10} ${yR} H${end + 40}`} />
            {els.map((e, i) => {
              const x0 = busX + i * STEP;
              const cx = x0 + STEP / 2;
              if (e.place === 'series' && e.join === 'parallel' && e.parts.length === 2) {
                // Two parts side by side: a split in the line.
                const [a, b] = e.parts as [NetPart, NetPart];
                return (
                  <g key={i}>
                    <path
                      d={`M${x0} ${yS} H${cx - 22} M${cx - 22} ${yS - 13} V${yS + 13} M${cx + 22} ${yS - 13} V${yS + 13} M${cx + 22} ${yS} H${x0 + STEP}`}
                    />
                    <path
                      d={`M${cx - 22} ${yS - 13} h4 M${cx + 18} ${yS - 13} h4 M${cx - 22} ${yS + 13} h4 M${cx + 18} ${yS + 13} h4`}
                    />
                    <Symbol kind={a.kind} x={cx} y={yS - 13} />
                    <Symbol kind={b.kind} x={cx} y={yS + 13} />
                    <Label x={cx} y={yS - 24} text={`${refOf(a)} ${value(a)}`} />
                    <Label x={cx} y={yS + 32} text={`${refOf(b)} ${value(b)}`} />
                  </g>
                );
              }
              if (e.place === 'series') {
                const p = e.parts[0]!;
                return (
                  <g key={i}>
                    <path d={`M${x0} ${yS} H${cx - 18} M${cx + 18} ${yS} H${x0 + STEP}`} />
                    <Symbol kind={p.kind} x={cx} y={yS} />
                    <Label x={cx} y={yS - 13} text={`${refOf(p)} ${value(p)}`} />
                  </g>
                );
              }
              // Shunt: from the line down to the return, its parts one above the other.
              const n = e.parts.length;
              const span = yR - yS;
              const seg = span / n;
              return (
                <g key={i}>
                  <path d={`M${x0} ${yS} H${x0 + STEP}`} />
                  <circle cx={cx} cy={yS} r="2" fill="currentColor" />
                  <circle cx={cx} cy={yR} r="2" fill="currentColor" />
                  {e.parts.map((p, j) => {
                    const cy = yS + seg * (j + 0.5);
                    return (
                      <g key={j}>
                        <path
                          d={`M${cx} ${yS + seg * j} V${cy - 18} M${cx} ${cy + 18} V${yS + seg * (j + 1)}`}
                        />
                        <Symbol kind={p.kind} x={cx} y={cy} vertical />
                        <Label
                          x={cx + 12}
                          y={cy + 4}
                          text={`${refOf(p)} ${value(p)}`}
                          anchor="start"
                        />
                      </g>
                    );
                  })}
                </g>
              );
            })}
            {/* Driver, wired + to the line unless the polarity is inverted. */}
            <path d={`M${busX + els.length * STEP} ${yS} H${end + 30} V${yS + 30}`} />
            <path d={`M${end + 30} ${yR} V${yR - 30}`} />
            <rect x={end + 24} y={yS + 30} width="12" height={yR - yS - 60} />
            <path
              d={`M${end + 36} ${yS + 36} L${end + 52} ${yS + 22} V${yR - 22} L${end + 36} ${yR - 36}`}
            />
            <Label x={end + 18} y={yS + 40} text={w.inverted ? '−' : '+'} anchor="end" />
            <Label x={end + 18} y={yR - 32} text={w.inverted ? '+' : '−'} anchor="end" />
            {w.inverted && <Label x={end + 58} y={yS + 24} text="inverted" anchor="start" />}
          </g>
        );
      })}
    </svg>
  );
}
