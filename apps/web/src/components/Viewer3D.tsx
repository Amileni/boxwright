import { useEffect, useMemo, useRef, useState } from 'react';
import { Canvas, type ThreeEvent } from '@react-three/fiber';
import { OrbitControls } from '@react-three/drei';
import { BufferAttribute, BufferGeometry } from 'three';
import {
  portMesh,
  type BoxResult,
  type Panel,
  type PanelId,
  type PortGeometry,
  type PortRoute,
  type RadiatorFace,
} from '@boxwright/geometry';
import type { ProjectResult } from '@boxwright/project';
import { useView } from '../lib/view.ts';

const WOOD = '#c9a875';
const DARK = '#2a2d33';

/** Direction a panel moves to in the exploded view, three.js axes. */
const OUTWARD: Record<PanelId, [number, number, number]> = {
  front: [0, 0, 1],
  back: [0, 0, -1],
  left: [-1, 0, 0],
  right: [1, 0, 0],
  top: [0, 1, 0],
  bottom: [0, -1, 0],
  // Inner panels stay in place, the chamber back slides out of the back.
  shelf: [0, 0, 0],
  'chamber-back': [0, 0, -0.5],
};

interface MenuState {
  id: PanelId;
  x: number;
  y: number;
}

/** Box coordinates (z from the front) → three.js, centred on the box. */
function toThree(box: BoxResult, [x, y, z]: [number, number, number]): [number, number, number] {
  const { width: W, height: H, depth: D } = box.external;
  return [x - W / 2, y - H / 2, -(z - D / 2)];
}

function PanelMesh({
  panel,
  box,
  highlight,
  onMenu,
}: {
  panel: Panel;
  box: BoxResult;
  highlight: boolean;
  onMenu: (m: MenuState) => void;
}) {
  const { transparent, hidden, isolated, exploded } = useView();
  const press = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  if (hidden.includes(panel.id) || (isolated && isolated !== panel.id)) return null;
  const see = transparent.includes(panel.id);
  const pos = toThree(box, panel.center);
  const gap = exploded ? Math.max(box.external.width, box.external.height) * 0.18 : 0;
  const o = OUTWARD[panel.id];
  const position: [number, number, number] = [
    pos[0] + o[0] * gap,
    pos[1] + o[1] * gap,
    pos[2] + o[2] * gap,
  ];

  const open = (e: ThreeEvent<MouseEvent | PointerEvent>) => {
    e.stopPropagation();
    onMenu({ id: panel.id, x: e.nativeEvent.offsetX, y: e.nativeEvent.offsetY });
  };

  return (
    <mesh
      position={position}
      onContextMenu={(e) => {
        e.nativeEvent.preventDefault();
        open(e);
      }}
      onPointerDown={(e) => {
        if (e.pointerType !== 'touch') return;
        e.stopPropagation();
        press.current = setTimeout(() => open(e), 550);
      }}
      onPointerUp={() => clearTimeout(press.current)}
      onPointerLeave={() => clearTimeout(press.current)}
    >
      <boxGeometry args={panel.size} />
      {/* A new material when transparency changes: three.js must recompile it. */}
      <meshStandardMaterial
        key={see ? 'see-through' : 'solid'}
        color={WOOD}
        transparent={see}
        opacity={see ? 0.18 : 1}
        depthWrite={!see}
        emissive={highlight ? '#f5b300' : '#000000'}
        emissiveIntensity={highlight ? 0.45 : 0}
      />
    </mesh>
  );
}

/** A driver seen from the front: frame, cone (or dome) and magnet. */
function DriverMesh({
  position,
  outer,
  depth,
}: {
  position: [number, number, number];
  outer: number;
  depth: number;
}) {
  return (
    <group position={position}>
      <mesh rotation={[Math.PI / 2, 0, 0]} position={[0, 0, 0.004]}>
        <cylinderGeometry args={[outer / 2, outer / 2, 0.008, 48]} />
        <meshStandardMaterial color={DARK} />
      </mesh>
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0, -depth * 0.35]}>
        <coneGeometry args={[outer * 0.42, depth * 0.7, 48, 1, true]} />
        <meshStandardMaterial color="#555b66" side={2} />
      </mesh>
      <mesh rotation={[Math.PI / 2, 0, 0]} position={[0, 0, -depth + 0.015]}>
        <cylinderGeometry args={[outer * 0.28, outer * 0.28, 0.03, 32]} />
        <meshStandardMaterial color="#7b818c" metalness={0.6} roughness={0.4} />
      </mesh>
    </group>
  );
}

/** Driver, ports and radiators drawn on their faces. */
function Parts({ result, box }: { result: ProjectResult; box: BoxResult }) {
  const { hidden, isolated, exploded } = useView();
  const layout = result.layout;
  const load = result.selected?.load;
  const mech = result.driver?.driver.mechanical;
  if (!layout || !load || !mech) return null;
  const { width: W, height: H, depth: D } = box.external;
  const gap = exploded ? Math.max(W, H) * 0.18 : 0;
  const frontVisible = !hidden.includes('front') && (!isolated || isolated === 'front');
  const outer = mech.outerDiameter?.value ?? 0.1;
  const depth = mech.depth?.value ?? 0.05;
  const frontZ = D / 2 + gap;
  const items = [];

  if (frontVisible) {
    const drivers = [
      { key: 'driver', at: layout.driver, outer, depth },
      ...(result.fronts ?? []).map((f, i) => ({
        key: `front${i}`,
        at: layout.fronts[i]!,
        outer: f.outer,
        depth: f.depth,
      })),
    ];
    for (const d of drivers) {
      if (!d.at) continue;
      items.push(
        <DriverMesh
          key={d.key}
          position={[d.at.x - W / 2, H / 2 - d.at.y, frontZ]}
          outer={d.outer}
          depth={d.depth}
        />,
      );
    }
    // Midrange pipe chamber, glued behind its cutout.
    const ch = result.chamber;
    const midAt = layout.fronts.at(-1);
    if (ch?.style === 'tube' && ch.tube && midAt) {
      const t = result.panels?.[0]?.thickness ?? 0.018;
      const len = ch.tube.length;
      items.push(
        <mesh
          key="mid-pipe"
          rotation={[Math.PI / 2, 0, 0]}
          position={[midAt.x - W / 2, H / 2 - midAt.y, frontZ - t - len / 2]}
        >
          <cylinderGeometry args={[ch.tube.outer / 2, ch.tube.outer / 2, len, 40, 1, false]} />
          <meshStandardMaterial color={ch.fits ? '#8f9aa8' : '#d9534f'} />
        </mesh>,
      );
    }
    if (load.kind === 'vented' && result.portRoutes && result.portGeometry) {
      result.portRoutes.forEach((route, i) => {
        items.push(
          <PrintedPort
            key={`printed${i}`}
            route={route}
            geometry={result.portGeometry!}
            box={box}
            gap={gap}
          />,
        );
      });
    } else if (load.kind === 'vented') {
      layout.ports.forEach((p, i) => {
        const r = load.port.diameter / 2;
        const len = load.port.length;
        items.push(
          <mesh
            key={`port${i}`}
            rotation={[Math.PI / 2, 0, 0]}
            position={[p.x - W / 2, H / 2 - p.y, frontZ - len / 2 + 0.003]}
          >
            <cylinderGeometry args={[r + 0.003, r + 0.003, len, 32, 1, true]} />
            <meshStandardMaterial color={DARK} side={2} />
          </mesh>,
        );
      });
    }
  }

  if (load.kind === 'passive-radiator' && box.radiatorOuterDiameter) {
    const face = result.panels?.find((p) => p.holes.some((h) => h.kind === 'radiator'));
    const visible = face && !hidden.includes(face.id) && (!isolated || isolated === face.id);
    if (visible) {
      const r = box.radiatorOuterDiameter / 2;
      layout.radiators.forEach((pos, i) => {
        const f: RadiatorFace = face.id === 'back' ? 'rear' : (face.id as RadiatorFace);
        let p: [number, number, number];
        let rot: [number, number, number];
        if (f === 'rear') {
          p = [pos.u - W / 2, H / 2 - pos.v, -D / 2 - 0.004 - gap];
          rot = [Math.PI / 2, 0, 0];
        } else if (f === 'bottom') {
          p = [pos.u - W / 2, -H / 2 - 0.004 - gap, D / 2 - pos.v];
          rot = [0, 0, 0];
        } else {
          const side = f === 'left' ? -1 : 1;
          p = [side * (W / 2 + 0.004 + gap), H / 2 - pos.v, D / 2 - pos.u];
          rot = [0, 0, Math.PI / 2];
        }
        items.push(
          <mesh key={`pr${i}`} position={p} rotation={rot}>
            <cylinderGeometry args={[r, r, 0.008, 48]} />
            <meshStandardMaterial color="#6d5aa8" />
          </mesh>,
        );
      });
    }
  }

  if (box.feetHeight) {
    const h = box.feetHeight;
    const s = Math.min(W, D) * 0.1;
    for (const [fx, fz] of [
      [-1, -1],
      [-1, 1],
      [1, -1],
      [1, 1],
    ] as const) {
      items.push(
        <mesh
          key={`foot${fx}${fz}`}
          position={[fx * (W / 2 - s), -H / 2 - h / 2 - gap, fz * (D / 2 - s)]}
        >
          <boxGeometry args={[s, h, s]} />
          <meshStandardMaterial color={DARK} />
        </mesh>,
      );
    }
  }
  return <>{items}</>;
}

/** 3D-printed port: the same mesh as the STL export, in box coordinates. */
function PrintedPort({
  route,
  geometry,
  box,
  gap,
}: {
  route: PortRoute;
  geometry: PortGeometry;
  box: BoxResult;
  gap: number;
}) {
  const geo = useMemo(() => {
    const mesh = portMesh(route, geometry, 32);
    const pos = new Float32Array(mesh.positions.length);
    for (let i = 0; i < mesh.positions.length; i += 3) {
      const [x, y, z] = toThree(box, [
        mesh.positions[i]!,
        mesh.positions[i + 1]!,
        mesh.positions[i + 2]!,
      ]);
      pos.set([x, y, z + gap], i);
    }
    // Mirroring z flips the winding: swap two vertices of each triangle.
    const idx = mesh.indices.slice();
    for (let i = 0; i < idx.length; i += 3) [idx[i + 1], idx[i + 2]] = [idx[i + 2]!, idx[i + 1]!];
    const g = new BufferGeometry();
    g.setAttribute('position', new BufferAttribute(pos, 3));
    g.setIndex(idx);
    g.computeVertexNormals();
    return g;
  }, [route, geometry, box, gap]);
  useEffect(() => () => geo.dispose(), [geo]);
  return (
    <mesh geometry={geo}>
      <meshStandardMaterial color={route.fits ? '#3d7bd9' : '#d9483d'} roughness={0.6} />
    </mesh>
  );
}

/** Panels whose size changed since the previous model, highlighted briefly. */
function useChanged(panels: Panel[] | undefined): Set<PanelId> {
  const previous = useRef<Map<PanelId, string>>(new Map());
  const [changed, setChanged] = useState<Set<PanelId>>(new Set());
  useEffect(() => {
    if (!panels) return;
    const now = new Map(panels.map((p) => [p.id, `${p.width.toFixed(4)}x${p.height.toFixed(4)}`]));
    const diff = new Set<PanelId>();
    if (previous.current.size) {
      for (const [id, size] of now) if (previous.current.get(id) !== size) diff.add(id);
    }
    previous.current = now;
    if (!diff.size) return;
    const show = setTimeout(() => setChanged(diff), 0);
    const hide = setTimeout(() => setChanged(new Set()), 900);
    return () => {
      clearTimeout(show);
      clearTimeout(hide);
    };
  }, [panels]);
  return changed;
}

/** Dynamic 3D view of the speaker (DESIGN.md, section 10.3). */
export default function Viewer3D({ result }: { result: ProjectResult }) {
  const box = result.box;
  const panels = result.panels;
  const view = useView();
  const [menu, setMenu] = useState<MenuState>();
  const changed = useChanged(panels);
  // The canvas can be measured before its container has its size (lazy loading,
  // hidden panes): measure again once it is on screen.
  useEffect(() => {
    const id = requestAnimationFrame(() => window.dispatchEvent(new Event('resize')));
    return () => cancelAnimationFrame(id);
  }, []);
  const size = useMemo(
    () => (box ? Math.max(box.external.width, box.external.height, box.external.depth) : 0.3),
    [box],
  );
  if (!box || !panels) return null;

  return (
    <div className="viewer" onClick={() => setMenu(undefined)}>
      <div className="viewer-tools">
        <label>
          <input
            type="checkbox"
            checked={view.exploded}
            onChange={(e) => view.setExploded(e.target.checked)}
          />{' '}
          Exploded
        </label>
        <label>
          <input
            type="checkbox"
            checked={view.dimensions}
            onChange={(e) => view.setDimensions(e.target.checked)}
          />{' '}
          Dimensions
        </label>
        <button type="button" className="link" onClick={view.showAll}>
          Show all
        </button>
        <span className="muted small">Right click or long press a panel</span>
      </div>
      {view.dimensions && (
        <p className="viewer-dims">
          W {Math.round(box.external.width * 1000)} × H {Math.round(box.external.height * 1000)} × D{' '}
          {Math.round(box.external.depth * 1000)} mm
          {box.feetHeight ? ` · feet ${Math.round(box.feetHeight * 1000)} mm` : ''}
        </p>
      )}
      <Canvas
        className="viewer-canvas"
        camera={{ position: [size * 1.4, size * 0.9, size * 1.8], fov: 40, near: 0.01, far: 50 }}
        onContextMenu={(e) => e.preventDefault()}
      >
        <ambientLight intensity={0.7} />
        <directionalLight position={[2, 3, 4]} intensity={1.6} />
        <directionalLight position={[-3, 1, -2]} intensity={0.5} />
        {panels.map((p) => (
          <PanelMesh
            key={p.id}
            panel={p}
            box={box}
            highlight={changed.has(p.id)}
            onMenu={setMenu}
          />
        ))}
        <Parts result={result} box={box} />
        <OrbitControls
          makeDefault
          enablePan={false}
          minDistance={size * 0.8}
          maxDistance={size * 6}
        />
      </Canvas>
      {menu && (
        <div className="menu viewer-menu" role="menu" style={{ left: menu.x, top: menu.y + 32 }}>
          <p className="menu-title">{panels.find((p) => p.id === menu.id)?.name}</p>
          <button
            type="button"
            role="menuitem"
            onClick={() => (view.toggleTransparent(menu.id), setMenu(undefined))}
          >
            {view.transparent.includes(menu.id) ? 'Make opaque' : 'Make transparent'}
          </button>
          <button
            type="button"
            role="menuitem"
            onClick={() => (view.hide(menu.id), setMenu(undefined))}
          >
            Hide
          </button>
          <button
            type="button"
            role="menuitem"
            onClick={() => (view.isolate(menu.id), setMenu(undefined))}
          >
            Isolate
          </button>
          <button
            type="button"
            role="menuitem"
            onClick={() => (view.showAll(), setMenu(undefined))}
          >
            Show all
          </button>
        </div>
      )}
    </div>
  );
}
