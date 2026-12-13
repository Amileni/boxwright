import {
  NODE_GND,
  NODE_IN,
  NODE_SPK_N,
  NODE_SPK_P,
  netlistToLadder,
  type Ladder,
  type NetPart,
  type WayNetlist,
} from '@boxwright/engine';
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
  lit,
}: {
  kind: NetPart['kind'];
  x: number;
  y: number;
  vertical?: boolean | undefined;
  lit?: boolean | undefined;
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
  return (
    <path
      d={d}
      transform={rot}
      className={lit ? 'schematic-lit' : undefined}
      strokeWidth={lit ? 2.6 : undefined}
    />
  );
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

/** Nodes of a netlist joined by its wires, as one name each. */
function mergedNodes(net: WayNetlist) {
  const parent = new Map<string, string>();
  const find = (n: string): string => {
    const p = parent.get(n);
    if (p === undefined || p === n) return n;
    const r = find(p);
    parent.set(n, r);
    return r;
  };
  const fixed = [NODE_GND, NODE_IN, NODE_SPK_P, NODE_SPK_N];
  for (const [a, b] of net.wires) {
    const ra = find(a);
    const rb = find(b);
    // A fixed node stays the name of its group.
    if (ra === rb) continue;
    if (fixed.includes(rb)) parent.set(ra, rb);
    else parent.set(rb, ra);
  }
  return find;
}

/** Columns of a circuit that is not a ladder: one per node, the ground as the return line. */
function nodeColumns(net: WayNetlist) {
  const find = mergedNodes(net);
  const gnd = find(NODE_GND);
  const cols: string[] = [find(NODE_IN)];
  const add = (n: string) => {
    const r = find(n);
    if (r !== gnd && !cols.includes(r)) cols.push(r);
  };
  for (const p of net.parts) p.nodes.forEach(add);
  // The driver's terminals last.
  for (const n of [NODE_SPK_P, NODE_SPK_N]) {
    const r = find(n);
    const i = cols.indexOf(r);
    if (i > 0) cols.splice(i, 1);
    if (r !== gnd && i !== 0) cols.push(r);
  }
  // Parts between two columns: the shortest on the line, longer ones stacked
  // above whatever they would overlap.
  const levels = new Map<NetPart, number>();
  const bridges = net.parts
    .map((p) => {
      const [u, v] = [cols.indexOf(find(p.nodes[0])), cols.indexOf(find(p.nodes[1]))].sort(
        (x, y) => x - y,
      ) as [number, number];
      return { p, u, v };
    })
    .filter((b) => b.u >= 0)
    .sort((x, y) => x.v - x.u - (y.v - y.u));
  const placed: { u: number; v: number; level: number }[] = [];
  for (const b of bridges) {
    const taken = new Set(placed.filter((q) => q.u < b.v && q.v > b.u).map((q) => q.level));
    let level = 0;
    while (taken.has(level)) level++;
    placed.push({ u: b.u, v: b.v, level });
    levels.set(b.p, level);
  }
  const maxLevel = Math.max(0, ...placed.map((q) => q.level));
  return { find, gnd, cols, levels, maxLevel };
}

/** Room above a way for parts stacked over its line. */
const LEVEL = 30;
const headroom = (d: Drawn) => ('net' in d ? nodeColumns(d.net).maxLevel * LEVEL : 0);

type Drawn = { ladder: Ladder } | { net: WayNetlist };

export function CrossoverSchematic({
  sys,
  parts,
  highlight,
}: {
  sys: SystemResult;
  parts: CrossoverPart[];
  /** Part shown in bold (hovered in the editor). */
  highlight?: NetPart | undefined;
}) {
  const refOf = (p: NetPart) => parts.find((x) => x.part === p)?.ref ?? '';
  const value = (p: NetPart) => fmt(p.value, UNIT[p.kind], 2);
  const drawn = new Map<string, Drawn>();
  for (const w of sys.ways) {
    if (w.network) drawn.set(w.id, { ladder: w.network });
    else if (w.netlist && w.netlist.parts.length) {
      const ladder = netlistToLadder(w.netlist);
      drawn.set(w.id, ladder ? { ladder } : { net: w.netlist });
    }
  }
  const ways = sys.ways.filter((w) => drawn.has(w.id));
  if (!ways.length) return null;
  const width0 = (w: (typeof ways)[number]) => {
    const d = drawn.get(w.id)!;
    return 'ladder' in d ? d.ladder.elements.length : nodeColumns(d.net).cols.length;
  };
  const rungs = Math.max(...ways.map(width0), 1);
  const width = 70 + rungs * STEP + 110;
  // Each way's top: the ways above, plus its own headroom.
  const tops: number[] = [];
  let y0 = 0;
  for (const w of ways) {
    const extra = headroom(drawn.get(w.id)!);
    tops.push(y0 + extra);
    y0 += ROW + extra;
  }
  const height = y0 + 10;
  const lastTop = tops.at(-1)!;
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
      {/* Amplifier buses down to every way. */}
      <Label x={6} y={tops[0]! + LINE + 4} text="+" anchor="start" />
      <Label x={6} y={tops[0]! + RET + 4} text="−" anchor="start" />
      <Label x={6} y={tops[0]! + LINE - 12} text="Amp" anchor="start" />
      <path d={`M14 ${tops[0]! + LINE} H${busX} V${lastTop + LINE}`} />
      <path d={`M14 ${tops[0]! + RET} H${busX - 10} V${lastTop + RET}`} />
      {ways.map((w, k) => {
        const top = tops[k]!;
        const yS = top + LINE;
        const yR = top + RET;
        const d = drawn.get(w.id)!;
        if ('net' in d) {
          return (
            <NodeDrawing
              key={w.id}
              label={w.label}
              net={d.net}
              top={top}
              busX={busX}
              first={k === 0}
              inverted={w.inverted}
              refOf={refOf}
              value={value}
              highlight={highlight}
            />
          );
        }
        const els = d.ladder.elements;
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
                    <Symbol kind={a.kind} x={cx} y={yS - 13} lit={a === highlight} />
                    <Symbol kind={b.kind} x={cx} y={yS + 13} lit={b === highlight} />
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
                    <Symbol kind={p.kind} x={cx} y={yS} lit={p === highlight} />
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
                        <Symbol kind={p.kind} x={cx} y={cy} vertical lit={p === highlight} />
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
            <path d={`M${busX + els.length * STEP} ${yS} H${end + 30}`} />
            <Driver x={end + 30} yS={yS} yR={yR} inverted={w.inverted} />
          </g>
        );
      })}
    </svg>
  );
}

/** Driver between the signal line and the return line at x, + on top unless inverted. */
function Driver({ x, yS, yR, inverted }: { x: number; yS: number; yR: number; inverted: boolean }) {
  return (
    <g>
      <path d={`M${x} ${yS} V${yS + 30} M${x} ${yR} V${yR - 30}`} />
      <rect x={x - 6} y={yS + 30} width="12" height={yR - yS - 60} />
      <path d={`M${x + 6} ${yS + 36} L${x + 22} ${yS + 22} V${yR - 22} L${x + 6} ${yR - 36}`} />
      <Label x={x - 12} y={yS + 40} text={inverted ? '−' : '+'} anchor="end" />
      <Label x={x - 12} y={yR - 32} text={inverted ? '+' : '−'} anchor="end" />
      {inverted && <Label x={x + 28} y={yS + 24} text="inverted" anchor="start" />}
    </g>
  );
}

/**
 * Any circuit: one column per node along the signal line, the ground as the
 * return line. Parts to the ground hang from their node; the others bridge
 * their two columns, stacked above the line.
 */
function NodeDrawing({
  label,
  net,
  top,
  busX,
  first,
  inverted,
  refOf,
  value,
  highlight,
}: {
  label: string;
  net: WayNetlist;
  top: number;
  busX: number;
  first: boolean;
  inverted: boolean;
  refOf: (p: NetPart) => string;
  value: (p: NetPart) => string;
  highlight: NetPart | undefined;
}) {
  const yS = top + LINE;
  const yR = top + RET;
  const { find, gnd, cols, levels, maxLevel } = nodeColumns(net);
  const xOf = (n: string) => busX + 20 + cols.indexOf(find(n)) * STEP;
  const spkP = find(NODE_SPK_P);
  const spkN = find(NODE_SPK_N);
  const end = busX + 20 + cols.length * STEP;
  const shunts = new Map<string, number>();
  return (
    <g>
      <Label x={busX + 4} y={top + 12 - maxLevel * LEVEL} text={label} anchor="start" />
      {!first && (
        <>
          <circle cx={busX} cy={yS} r="2" fill="currentColor" />
          <circle cx={busX - 10} cy={yR} r="2" fill="currentColor" />
        </>
      )}
      <path d={`M${busX - 10} ${yR} H${end + 40}`} />
      <path d={`M${busX} ${yS} H${xOf(NODE_IN)}`} />
      {cols.map((n) => (
        <circle key={n} cx={xOf(n)} cy={yS} r="2.5" fill="currentColor" />
      ))}
      {net.parts.map((p) => {
        const a = find(p.nodes[0]);
        const b = find(p.nodes[1]);
        const ref = `${refOf(p)} ${value(p)}`;
        const lit = p === highlight;
        if (a === gnd || b === gnd) {
          const n = a === gnd ? b : a;
          const k = shunts.get(n) ?? 0;
          shunts.set(n, k + 1);
          const x = xOf(n) + 14 + k * 30;
          const cy = (yS + yR) / 2;
          return (
            <g key={p.id}>
              <path d={`M${xOf(n)} ${yS} H${x} V${cy - 18} M${x} ${cy + 18} V${yR}`} />
              <Symbol kind={p.kind} x={x} y={cy} vertical lit={lit} />
              <Label x={x + 10} y={cy + 4} text={ref} anchor="start" />
            </g>
          );
        }
        const [xa, xb] = [xOf(a), xOf(b)].sort((u, v) => u - v) as [number, number];
        const y = yS - (levels.get(p) ?? 0) * LEVEL;
        const cx = (xa + xb) / 2;
        return (
          <g key={p.id}>
            <path d={`M${xa} ${yS} V${y} H${cx - 18} M${cx + 18} ${y} H${xb} V${yS}`} />
            <Symbol kind={p.kind} x={cx} y={y} lit={lit} />
            <Label x={cx} y={y - 12} text={ref} anchor="middle" />
          </g>
        );
      })}
      {spkN === gnd ? (
        <>
          <path d={`M${xOf(spkP)} ${yS} H${end + 30}`} />
          <Driver x={end + 30} yS={yS} yR={yR} inverted={inverted} />
        </>
      ) : (
        <>
          {/* The driver's − goes back to its own node. */}
          <path
            d={`M${xOf(spkP)} ${yS} H${end + 30} M${end + 30} ${yR - 14} H${xOf(spkN)} V${yS}`}
          />
          <Driver x={end + 30} yS={yS} yR={yR - 14} inverted={inverted} />
        </>
      )}
    </g>
  );
}
