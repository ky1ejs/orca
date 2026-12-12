import type {
  CollectionArgument,
  ElementDefinition,
  LayoutOptions,
  StylesheetJson,
} from 'cytoscape';
import {
  TaskGraphEdgeKind,
  TaskStatus,
  type TaskGraphQuery,
} from '../../../graphql/__generated__/generated.js';

export type TaskGraphData = TaskGraphQuery['taskGraph'];
type TaskGraphNode = TaskGraphData['nodes'][number];

/**
 * How each kind of link is drawn. `directed` links get an arrow from the
 * source task to the target. Adding a kind to TaskGraphEdgeKind on the
 * backend fails the type check here until it has a style.
 */
export const EDGE_KIND_STYLES: Record<
  TaskGraphEdgeKind,
  { label: string; directed: boolean; line: 'solid' | 'dashed' | 'dotted' }
> = {
  [TaskGraphEdgeKind.Blocks]: { label: 'Blocks', directed: true, line: 'solid' },
  [TaskGraphEdgeKind.RelatesTo]: { label: 'Relates to', directed: false, line: 'dashed' },
  [TaskGraphEdgeKind.Duplicates]: { label: 'Duplicates', directed: true, line: 'dotted' },
  [TaskGraphEdgeKind.CreatedFrom]: { label: 'Created from', directed: true, line: 'dotted' },
};

/** Titles are cut to this many characters so each fits on one line of its node. */
const TITLE_CHARS = 30;

function nodeLabel(node: TaskGraphNode): string {
  const title =
    node.title.length > TITLE_CHARS ? `${node.title.slice(0, TITLE_CHARS - 1)}…` : node.title;
  return `${node.displayId}\n${title}`;
}

/**
 * Each task's distance from the root in links, whichever way a link points.
 * The backend returns tasks within the depth asked for, so every task is
 * reached.
 */
export function depthsFrom(graph: TaskGraphData): Map<string, number> {
  const neighbours = new Map<string, string[]>();
  for (const { sourceTaskId: a, targetTaskId: b } of graph.edges) {
    neighbours.set(a, [...(neighbours.get(a) ?? []), b]);
    neighbours.set(b, [...(neighbours.get(b) ?? []), a]);
  }
  const depths = new Map([[graph.rootTaskId, 0]]);
  const queue = [graph.rootTaskId];
  for (let i = 0; i < queue.length; i++) {
    const depth = depths.get(queue[i])! + 1;
    for (const next of neighbours.get(queue[i]) ?? []) {
      if (depths.has(next)) continue;
      depths.set(next, depth);
      queue.push(next);
    }
  }
  return depths;
}

/** Cytoscape elements for a graph, with the data the stylesheet and layout read. */
export function toElements(graph: TaskGraphData, depths: Map<string, number>): ElementDefinition[] {
  const elements: ElementDefinition[] = graph.nodes.map((node) => ({
    group: 'nodes',
    data: {
      id: node.id,
      label: nodeLabel(node),
      status: node.status,
      depth: depths.get(node.id) ?? 0,
      root: node.id === graph.rootTaskId,
      archived: node.archivedAt != null,
    },
  }));
  for (const edge of graph.edges) {
    elements.push({
      group: 'edges',
      data: {
        // Starts with the kind and a colon, so it can never equal a task id.
        id: edge.id,
        source: edge.sourceTaskId,
        target: edge.targetTaskId,
        kind: edge.kind,
      },
    });
  }
  return elements;
}

/** A string that changes only when tasks or links are added or removed. */
export function structureKey(graph: TaskGraphData): string {
  const nodes = graph.nodes.map((n) => n.id).sort();
  const edges = graph.edges.map((e) => e.id).sort();
  return `${graph.rootTaskId}|${nodes.join(',')}|${edges.join(',')}`;
}

/** The theme colours the canvas draws with, read from the app's CSS variables. */
interface GraphTheme {
  surface: string;
  surfaceRaised: string;
  fg: string;
  fgMuted: string;
  edge: string;
  accent: string;
  status: Record<TaskStatus, string>;
}

/**
 * The CSS variable each colour is read from, and the dark theme's value for
 * when the variable is missing or in a form Cytoscape can't parse. Status
 * colours match StatusIcon's.
 */
const THEME_VARIABLES = {
  surface: ['--surface', '#0e0e0e'],
  surfaceRaised: ['--surface-raised', '#161616'],
  fg: ['--fg', '#f5f5f4'],
  fgMuted: ['--fg-muted', '#8d8d8b'],
  edge: ['--surface-active', '#4f4f4d'],
  accent: ['--accent', '#f3f3f2'],
} as const satisfies Record<Exclude<keyof GraphTheme, 'status'>, readonly [string, string]>;

const STATUS_VARIABLES: Record<TaskStatus, readonly [string, string]> = {
  [TaskStatus.Todo]: ['--fg-muted', '#8d8d8b'],
  [TaskStatus.InProgress]: ['--info-text', '#7dd3fc'],
  [TaskStatus.InReview]: ['--warning-text', '#fbbf24'],
  [TaskStatus.Done]: ['--success-text', '#4ade80'],
  [TaskStatus.Cancelled]: ['--error-text', '#f87171'],
};

// Cytoscape parses hex, rgb() and hsl() colours only.
const PARSEABLE_COLOR = /^(#[0-9a-f]{3,8}|rgba?\([^)]*\)|hsla?\([^)]*\))$/i;

export function readGraphTheme(element: Element): GraphTheme {
  const style = getComputedStyle(element);
  const read = ([name, fallback]: readonly [string, string]) => {
    const value = style.getPropertyValue(name).trim();
    return PARSEABLE_COLOR.test(value) ? value : fallback;
  };
  const mapValues = <K extends string>(table: Record<K, readonly [string, string]>) =>
    Object.fromEntries(
      Object.entries(table).map(([key, entry]) => [key, read(entry as readonly [string, string])]),
    ) as Record<K, string>;
  return { ...mapValues(THEME_VARIABLES), status: mapValues(STATUS_VARIABLES) };
}

/** True when two themes would draw the same stylesheet. */
export function sameTheme(a: GraphTheme, b: GraphTheme): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

export function graphStylesheet(theme: GraphTheme): StylesheetJson {
  const statusStyles = Object.entries(theme.status).map(([status, color]) => ({
    selector: `node[status = "${status}"]`,
    style: { 'border-color': color },
  }));
  const edgeStyles = Object.entries(EDGE_KIND_STYLES).map(([kind, s]) => ({
    selector: `edge[kind = "${kind}"]`,
    style: {
      'line-style': s.line,
      'target-arrow-shape': s.directed ? 'triangle' : 'none',
    },
  }));

  return [
    {
      selector: 'node',
      style: {
        shape: 'round-rectangle',
        // A fixed size is cheaper than sizing each node to its label, and keeps
        // the graph tidy.
        width: 200,
        height: 44,
        'background-color': theme.surfaceRaised,
        'border-width': 2,
        label: 'data(label)',
        color: theme.fg,
        'font-size': 11,
        'text-wrap': 'wrap',
        'text-max-width': '184px',
        'text-valign': 'center',
        'text-halign': 'center',
        // Labels stop drawing once they'd be too small to read, which keeps
        // zoomed-out views of big graphs fast.
        'min-zoomed-font-size': 6,
      },
    },
    ...statusStyles,
    {
      selector: 'node[?root]',
      style: { 'border-width': 3, 'background-color': theme.surface, 'font-weight': 'bold' },
    },
    { selector: 'node[?archived]', style: { opacity: 0.5 } },
    {
      selector: 'edge',
      style: {
        width: 1.5,
        'line-color': theme.edge,
        'target-arrow-color': theme.edge,
        // Bezier keeps two links between the same tasks apart.
        'curve-style': 'bezier',
        'arrow-scale': 0.9,
      },
    },
    ...edgeStyles,
    { selector: 'node.hover', style: { 'border-color': theme.accent } },
    {
      selector: 'edge.hover',
      style: { 'line-color': theme.accent, 'target-arrow-color': theme.accent },
    },
  ];
}

/**
 * Up to this many tasks at one distance from the root, tasks are laid out in
 * rows by distance, which reads best for chains of blocking tasks. Past it a
 * row gets too wide, so tasks go in rings around the root instead.
 */
const MAX_ROW_WIDTH = 12;

/** `root` is the root task's node, so its id never has to be written as a selector. */
export function layoutFor(depths: Map<string, number>, root: CollectionArgument): LayoutOptions {
  const perDepth = new Map<number, number>();
  for (const depth of depths.values()) {
    perDepth.set(depth, (perDepth.get(depth) ?? 0) + 1);
  }
  const widest = Math.max(0, ...perDepth.values());
  const maxDepth = Math.max(0, ...perDepth.keys());
  const common = {
    animate: false,
    fit: true,
    padding: 32,
    avoidOverlap: true,
    // Labels wrap inside the fixed node size, so there is nothing to measure.
    nodeDimensionsIncludeLabels: false,
  } as const;

  if (widest <= MAX_ROW_WIDTH) {
    return {
      ...common,
      name: 'breadthfirst',
      roots: root,
      directed: false,
      spacingFactor: 1.1,
    };
  }
  return {
    ...common,
    name: 'concentric',
    concentric: (node) => maxDepth - (node.data('depth') as number),
    levelWidth: () => 1,
    minNodeSpacing: 24,
  };
}
