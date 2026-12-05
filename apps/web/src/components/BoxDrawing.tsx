import { sampleRoute, type FaceId } from '@boxwright/geometry';
import type { ProjectResult } from '@boxwright/project';

/**
 * Front and side views of the box, to scale, from the same layout as the 3D
 * view: every driver where it really is, the port along its route (dashed
 * inside the box), the midrange chamber, radiators on their face, feet. The
 * side view looks at the right side: the front is on the left.
 */
export function BoxDrawing({ result }: { result: ProjectResult }) {
  const box = result.box;
  const layout = result.layout;
  if (!box || !layout) return null;
  const { width: W, height: H, depth: D } = box.external;
  const t = result.panels?.[0]?.thickness ?? 0.018;
  const feet = box.feetHeight ?? 0;
  const gap = Math.max(W, D) * 0.35;
  const pad = Math.max(W, H) * 0.12;
  const totalW = W + gap + D + 2 * pad;
  const totalH = H + feet + 2 * pad;
  const top = pad;
  const fx = pad; // front view origin
  const sx = pad + W + gap; // side view origin
  const font = Math.max(W, H) * 0.045;
  const label = (m: number) => `${Math.round(m * 1000)}`;

  const mech = result.driver?.driver.mechanical;
  const drivers = [
    {
      x: layout.driver.x,
      y: layout.driver.y,
      outer: mech?.outerDiameter?.value ?? 0.1,
      depth: mech?.depth?.value ?? 0.05,
    },
    ...(result.fronts ?? []).map((f, i) => ({
      x: layout.fronts[i]!.x,
      y: layout.fronts[i]!.y,
      outer: f.outer,
      depth: f.depth,
    })),
  ];

  // Port: its route projected on both views, and its mouth on its face.
  const routes = result.portRoutes ?? [];
  const portFace: FaceId = layout.portFace;
  const portOuter = result.portGeometry
    ? 2 * (result.portGeometry.throatRadius + result.portGeometry.wall)
    : 0;
  const polyline = (pts: [number, number][]) => pts.map(([a, b]) => `${a},${b}`).join(' ');

  const load = result.selected?.load;
  const radiatorFace =
    load?.kind === 'passive-radiator'
      ? result.panels?.find((p) => p.holes.some((h) => h.kind === 'radiator'))?.id
      : undefined;
  const prR = (box.radiatorOuterDiameter ?? 0) / 2;
  const ch = result.chamber;

  return (
    <svg
      className="box-drawing"
      viewBox={`0 0 ${totalW} ${totalH + font * 2}`}
      role="img"
      aria-label={`Box ${label(W)} × ${label(H)} × ${label(D)} mm, front and side views`}
    >
      <g className="panel">
        <rect x={fx} y={top} width={W} height={H} />
        <rect x={sx} y={top} width={D} height={H} />
      </g>

      {/* Inside, seen through: chamber and port routes (dashed). */}
      {ch?.style === 'partition' && ch.height !== undefined && ch.depth !== undefined && (
        <g className="hidden-part">
          <rect x={fx + t} y={top + t + ch.height} width={W - 2 * t} height={t} />
          <rect x={sx + t} y={top + t + ch.height} width={ch.depth} height={t} />
          {ch.backWall && <rect x={sx + t + ch.depth} y={top + t} width={t} height={ch.height} />}
        </g>
      )}
      {ch?.style === 'tube' && ch.tube && layout.fronts.length > 0 && (
        <rect
          className="hidden-part"
          x={sx + t}
          y={top + layout.fronts.at(-1)!.y - ch.tube.outer / 2}
          width={ch.tube.length}
          height={ch.tube.outer}
        />
      )}
      {routes.map((r, i) => {
        const pts = sampleRoute(r, 0.005).map((s) => s.p);
        return (
          <g key={i} className={r.fits ? 'port-route' : 'port-route bad'}>
            <polyline
              points={polyline(pts.map((p) => [fx + p[0], top + H - p[1]]))}
              strokeWidth={portOuter}
            />
            <polyline
              points={polyline(pts.map((p) => [sx + p[2], top + H - p[1]]))}
              strokeWidth={portOuter}
            />
          </g>
        );
      })}

      {/* Front view: drivers where they are. */}
      {drivers.map((d, i) => (
        <g key={i}>
          <circle className="driver" cx={fx + d.x} cy={top + d.y} r={d.outer / 2} />
          <circle className="driver-cone" cx={fx + d.x} cy={top + d.y} r={d.outer * 0.27} />
          <rect
            className="driver-side"
            x={sx}
            y={top + d.y - d.outer * 0.4}
            width={d.depth}
            height={d.outer * 0.8}
          />
        </g>
      ))}

      {/* Port mouths on their face. */}
      {layout.ports.map((p, i) => {
        const r = (routes[i]?.baffleHole ?? portOuter) / 2;
        if (portFace === 'front')
          return <circle key={i} className="port" cx={fx + p.u} cy={top + p.v} r={r} />;
        if (portFace === 'rear')
          return (
            <g key={i}>
              <circle className="hidden-part" cx={fx + p.u} cy={top + p.v} r={r} />
              <line
                className="port-edge"
                x1={sx + D}
                x2={sx + D}
                y1={top + p.v - r}
                y2={top + p.v + r}
              />
            </g>
          );
        if (portFace === 'right' || portFace === 'left')
          return (
            <g key={i}>
              <circle
                className={portFace === 'right' ? 'port' : 'hidden-part'}
                cx={sx + p.u}
                cy={top + p.v}
                r={r}
              />
              <line
                className="port-edge"
                x1={portFace === 'left' ? fx : fx + W}
                x2={portFace === 'left' ? fx : fx + W}
                y1={top + p.v - r}
                y2={top + p.v + r}
              />
            </g>
          );
        return (
          <g key={i}>
            <line
              className="port-edge"
              x1={fx + p.u - r}
              x2={fx + p.u + r}
              y1={top + H}
              y2={top + H}
            />
            <line
              className="port-edge"
              x1={sx + p.v - r}
              x2={sx + p.v + r}
              y1={top + H}
              y2={top + H}
            />
          </g>
        );
      })}

      {/* Radiators on their face. */}
      {layout.radiators.map((p, i) => {
        if (radiatorFace === 'back')
          return (
            <g key={i}>
              <circle className="hidden-part" cx={fx + p.u} cy={top + p.v} r={prR} />
              <line
                className="hidden-part"
                x1={sx + D}
                x2={sx + D}
                y1={top + p.v - prR}
                y2={top + p.v + prR}
              />
            </g>
          );
        if (radiatorFace === 'left' || radiatorFace === 'right')
          return (
            <circle
              key={i}
              className={radiatorFace === 'right' ? 'radiator' : 'hidden-part'}
              cx={sx + p.u}
              cy={top + p.v}
              r={prR}
            />
          );
        if (radiatorFace === 'bottom')
          return (
            <g key={i}>
              <line
                className="hidden-part"
                x1={fx + p.u - prR}
                x2={fx + p.u + prR}
                y1={top + H}
                y2={top + H}
              />
              <line
                className="hidden-part"
                x1={sx + p.v - prR}
                x2={sx + p.v + prR}
                y1={top + H}
                y2={top + H}
              />
            </g>
          );
        return null;
      })}

      {feet > 0 &&
        [fx + W * 0.1, fx + W * 0.82, sx + D * 0.1, sx + D * 0.82].map((x, i) => (
          <rect
            key={i}
            className="foot"
            x={x}
            y={top + H}
            width={(i < 2 ? W : D) * 0.08}
            height={feet}
          />
        ))}

      <g className="dim" fontSize={font}>
        <text x={fx + W / 2} y={top + H + feet + font * 1.6} textAnchor="middle">
          W {label(W)}
        </text>
        <text x={sx + D / 2} y={top + H + feet + font * 1.6} textAnchor="middle">
          D {label(D)}
        </text>
        <text
          x={fx - font * 0.4}
          y={top + H / 2}
          textAnchor="end"
          dominantBaseline="middle"
          transform={`rotate(-90 ${fx - font * 0.4} ${top + H / 2})`}
        >
          H {label(H)}
        </text>
        <text x={fx + W / 2} y={top - font * 0.5} textAnchor="middle" className="view-label">
          Front
        </text>
        <text x={sx + D / 2} y={top - font * 0.5} textAnchor="middle" className="view-label">
          Right side
        </text>
      </g>
    </svg>
  );
}
