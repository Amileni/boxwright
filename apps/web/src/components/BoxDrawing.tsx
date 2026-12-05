import type { BoxResult, RadiatorFace } from '@boxwright/geometry';

interface Props {
  box: BoxResult;
  driverOuter: number;
  port?: { diameter: number; count: number };
  radiatorFace?: RadiatorFace;
  radiatorCount?: number;
}

/**
 * Front and side views of a rectangular box, to scale. Hidden parts (radiator
 * on the rear or bottom) are dashed. A preview until the 3D view (lot 2).
 */
export function BoxDrawing({ box, driverOuter, port, radiatorFace, radiatorCount = 1 }: Props) {
  const { width: W, height: H, depth: D } = box.external;
  const feet = box.feetHeight ?? 0;
  const gap = Math.max(W, D) * 0.35;
  const pad = Math.max(W, H) * 0.12;
  const totalW = W + gap + D + 2 * pad;
  const totalH = H + feet + 2 * pad;
  const top = pad;
  const frontX = pad;
  const sideX = pad + W + gap;
  const r = driverOuter / 2;
  const prR = (box.radiatorOuterDiameter ?? 0) / 2;

  // Driver in the upper part of the front, port below it.
  const driverCy = top + Math.max(r + 0.03, H * 0.38);
  const portCy = top + H - Math.max(0.05, (port?.diameter ?? 0) * 1.2);
  const portXs = port
    ? Array.from({ length: port.count }, (_, i) => frontX + (W * (i + 1)) / (port.count + 1))
    : [];
  const prXs = Array.from({ length: radiatorCount }, (_, i) => (i + 1) / (radiatorCount + 1));

  const label = (m: number) => `${Math.round(m * 1000)}`;
  const font = Math.max(W, H) * 0.045;

  return (
    <svg
      className="box-drawing"
      viewBox={`0 0 ${totalW} ${totalH + font * 2}`}
      role="img"
      aria-label={`Box ${label(W)} × ${label(H)} × ${label(D)} mm`}
    >
      <g className="panel">
        <rect x={frontX} y={top} width={W} height={H} />
        <rect x={sideX} y={top} width={D} height={H} />
      </g>
      {/* front view */}
      <circle className="driver" cx={frontX + W / 2} cy={driverCy} r={r} />
      <circle className="driver-cone" cx={frontX + W / 2} cy={driverCy} r={r * 0.55} />
      {portXs.map((x, i) => (
        <circle key={i} className="port" cx={x} cy={portCy} r={(port?.diameter ?? 0) / 2} />
      ))}
      {radiatorFace === 'rear' &&
        prXs.map((f, i) => (
          <circle key={i} className="hidden-part" cx={frontX + W * f} cy={top + H / 2} r={prR} />
        ))}
      {(radiatorFace === 'left' || radiatorFace === 'right') &&
        prXs.map((f, i) => (
          <circle key={i} className="radiator" cx={sideX + D * f} cy={top + H / 2} r={prR} />
        ))}
      {radiatorFace === 'bottom' &&
        prXs.map((f, i) => (
          <line
            key={i}
            className="hidden-part"
            x1={sideX + D * f - prR}
            x2={sideX + D * f + prR}
            y1={top + H - 0.004}
            y2={top + H - 0.004}
          />
        ))}
      {radiatorFace === 'rear' &&
        prXs.map((_, i) => (
          <line
            key={i}
            className="hidden-part"
            x1={sideX + D - 0.004}
            x2={sideX + D - 0.004}
            y1={top + H / 2 - prR}
            y2={top + H / 2 + prR}
          />
        ))}
      {/* side view: driver depth */}
      <rect
        className="driver-side"
        x={sideX}
        y={driverCy - r}
        width={Math.min(D * 0.6, r * 0.9)}
        height={2 * r}
      />
      {feet > 0 &&
        [
          frontX + W * 0.1,
          frontX + W * 0.9 - W * 0.08,
          sideX + D * 0.1,
          sideX + D * 0.9 - D * 0.08,
        ].map((x, i) => (
          <rect
            key={i}
            className="foot"
            x={x}
            y={top + H}
            width={(i < 2 ? W : D) * 0.08}
            height={feet}
          />
        ))}
      {/* dimensions */}
      <g className="dim" fontSize={font}>
        <text x={frontX + W / 2} y={top + H + feet + font * 1.6} textAnchor="middle">
          W {label(W)}
        </text>
        <text x={sideX + D / 2} y={top + H + feet + font * 1.6} textAnchor="middle">
          D {label(D)}
        </text>
        <text
          x={frontX - font * 0.4}
          y={top + H / 2}
          textAnchor="end"
          dominantBaseline="middle"
          transform={`rotate(-90 ${frontX - font * 0.4} ${top + H / 2})`}
        >
          H {label(H)}
        </text>
        <text x={frontX + W / 2} y={top - font * 0.5} textAnchor="middle" className="view-label">
          Front
        </text>
        <text x={sideX + D / 2} y={top - font * 0.5} textAnchor="middle" className="view-label">
          Side
        </text>
      </g>
    </svg>
  );
}
