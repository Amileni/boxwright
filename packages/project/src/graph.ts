/**
 * Calculation graph (DESIGN.md, section 6). Each node lists the nodes it reads.
 * Used to explain "what does this parameter affect?" in the interface.
 */
export const GRAPH = {
  context: [],
  targets: ['context'],
  driver: [],
  recommendation: ['driver', 'targets'],
  load: ['recommendation'],
  boxVolume: ['load'],
  response: ['load', 'driver'],
  maxSpl: ['response', 'targets'],
  enclosure: [],
  electronics: [],
  geometry: ['boxVolume', 'driver', 'enclosure', 'load', 'electronics'],
  baffle: ['geometry', 'response'],
  filters: ['baffle', 'response'],
  build: [],
  cutting: ['geometry', 'build'],
} as const satisfies Record<string, readonly string[]>;

export type GraphNode = keyof typeof GRAPH;

/** All nodes that depend, directly or not, on `node` (including itself). */
export function downstream(node: GraphNode): Set<GraphNode> {
  const out = new Set<GraphNode>([node]);
  let grew = true;
  while (grew) {
    grew = false;
    for (const [n, deps] of Object.entries(GRAPH) as [GraphNode, readonly GraphNode[]][]) {
      if (!out.has(n) && deps.some((d) => out.has(d))) {
        out.add(n);
        grew = true;
      }
    }
  }
  return out;
}

/** Outputs shown to the user, and the node that produces each. */
export const OUTPUTS = {
  'chart-response': 'filters',
  'chart-filters': 'filters',
  'chart-impedance': 'filters',
  'chart-excursion': 'filters',
  'chart-vent': 'response',
  'chart-maxspl': 'maxSpl',
  'chart-delay': 'response',
  dimensions: 'geometry',
  volume: 'boxVolume',
  recommendation: 'recommendation',
  'view-3d': 'geometry',
  'cut-plan': 'cutting',
} as const satisfies Record<string, GraphNode>;

export type OutputId = keyof typeof OUTPUTS;

/** Which outputs change when a node changes. */
export function affectedOutputs(node: GraphNode): OutputId[] {
  const d = downstream(node);
  return (Object.keys(OUTPUTS) as OutputId[]).filter((o) => d.has(OUTPUTS[o]));
}

/** Human-readable path, e.g. Qts → recommendation → load → box volume → geometry. */
export function influencePath(from: GraphNode, to: GraphNode): GraphNode[] | undefined {
  const prev = new Map<GraphNode, GraphNode>();
  const queue: GraphNode[] = [from];
  const seen = new Set<GraphNode>([from]);
  while (queue.length) {
    const n = queue.shift()!;
    if (n === to) {
      const path = [n];
      let p = prev.get(n);
      while (p) {
        path.unshift(p);
        p = prev.get(p);
      }
      return path;
    }
    for (const [m, deps] of Object.entries(GRAPH) as [GraphNode, readonly GraphNode[]][]) {
      if (!seen.has(m) && deps.includes(n as never)) {
        seen.add(m);
        prev.set(m, n);
        queue.push(m);
      }
    }
  }
  return undefined;
}
