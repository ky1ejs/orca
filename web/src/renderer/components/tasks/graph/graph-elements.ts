import type {
  Core,
  ElementDefinition,
  NodeSingular,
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
 * source task to the target, and `width` is the line's width in pixels. Adding a kind to TaskGraphEdgeKind on the
 * backend fails the type check here until it has a style.
 */
export const EDGE_KIND_STYLES: Record<
  TaskGraphEdgeKind,
  { label: string; directed: boolean; line: 'solid' | 'dashed' | 'dotted'; width: number }
> = {
  [TaskGraphEdgeKind.SubTask]: { label: 'Sub-task', directed: true, line: 'solid', width: 3 },
  [TaskGraphEdgeKind.Blocks]: { label: 'Blocks', directed: true, line: 'solid', width: 1.5 },
  [TaskGraphEdgeKind.RelatesTo]: {
    label: 'Relates to',
    directed: false,
    line: 'dashed',
    width: 1.5,
  },
  [TaskGraphEdgeKind.Duplicates]: {
    label: 'Duplicates',
    directed: true,
    line: 'dotted',
    width: 1.5,
  },
  [TaskGraphEdgeKind.CreatedFrom]: {
    label: 'Created from',
    directed: true,
    line: 'dotted',
    width: 1.5,
  },
};

/** Node size, shared by the stylesheet and the layout. */
const NODE_WIDTH = 200;
const NODE_HEIGHT = 44;
const FONT_SIZE = 11;
/** Labels are drawn from this zoom up; see min-zoomed-font-size. */
export const READABLE_ZOOM = 0.7;
const MIN_ZOOM = 0.1;

/** Tasks per row. Three across fit the task page's graph pane at a readable zoom. */
const COLUMNS = 3;
const CELL_WIDTH = NODE_WIDTH + 32;
const CELL_HEIGHT = NODE_HEIGHT + 32;
/** Extra space between the rows of one distance and the next. */
const BAND_GAP = 48;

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
      width: s.width,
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
        width: NODE_WIDTH,
        height: NODE_HEIGHT,
        'background-color': theme.surfaceRaised,
        'border-width': 2,
        label: 'data(label)',
        color: theme.fg,
        'font-size': FONT_SIZE,
        'text-wrap': 'wrap',
        'text-max-width': `${NODE_WIDTH - 16}px`,
        'text-valign': 'center',
        'text-halign': 'center',
        // Labels stop drawing once they'd be too small to read, which keeps
        // zoomed-out views of big graphs fast.
        'min-zoomed-font-size': Math.floor(FONT_SIZE * READABLE_ZOOM),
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
 * Places tasks in bands by distance from the root, top to bottom, wrapping
 * each band onto rows of at most COLUMNS tasks so the graph never gets wider
 * than the pane can show at a readable zoom. Within a band, tasks are ordered
 * by where the tasks they link to in the band above sit, which keeps most
 * links short and uncrossed. Runs in one pass, so it costs nothing next to
 * drawing.
 */
export function bandPositions(
  graph: TaskGraphData,
  depths: Map<string, number>,
): Map<string, { x: number; y: number }> {
  const neighbours = new Map<string, string[]>();
  for (const { sourceTaskId: a, targetTaskId: b } of graph.edges) {
    neighbours.set(a, [...(neighbours.get(a) ?? []), b]);
    neighbours.set(b, [...(neighbours.get(b) ?? []), a]);
  }
  const bands: string[][] = [];
  for (const node of graph.nodes) {
    const depth = depths.get(node.id);
    if (depth === undefined) continue;
    (bands[depth] ??= []).push(node.id);
  }

  const positions = new Map<string, { x: number; y: number }>();
  let top = 0;
  for (const [depth, band = []] of bands.entries()) {
    // Mean x of each task's links in the band above; the backend's order breaks ties.
    const anchor = (id: string) => {
      const xs = (neighbours.get(id) ?? [])
        .filter((n) => depths.get(n) === depth - 1)
        .map((n) => positions.get(n)?.x ?? 0);
      return xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0;
    };
    const ordered = band
      .map((id, index) => ({ id, index, x: anchor(id) }))
      .sort((a, b) => a.x - b.x || a.index - b.index);
    const rows = Math.ceil(ordered.length / COLUMNS);
    ordered.forEach(({ id }, i) => {
      const row = Math.floor(i / COLUMNS);
      const inRow = Math.min(COLUMNS, ordered.length - row * COLUMNS);
      const column = i % COLUMNS;
      positions.set(id, {
        x: (column - (inRow - 1) / 2) * CELL_WIDTH,
        y: top + row * CELL_HEIGHT,
      });
    });
    top += rows * CELL_HEIGHT + BAND_GAP;
  }
  return positions;
}

export function layoutFor(graph: TaskGraphData, depths: Map<string, number>): LayoutOptions {
  return {
    name: 'preset',
    positions: Object.fromEntries(bandPositions(graph, depths)),
    animate: false,
    fit: true,
    padding: 32,
  };
}

/**
 * Called after a layout has fitted the graph to the pane. A graph too big to
 * read at that zoom is shown at a readable zoom with the root at the top, and
 * the zoom-out limit is lowered so the whole graph can still be seen.
 */
export function frameGraph(cy: Core, root: NodeSingular) {
  const fitZoom = cy.zoom();
  cy.minZoom(Math.min(MIN_ZOOM, fitZoom));
  if (fitZoom >= READABLE_ZOOM) return;
  cy.zoom(READABLE_ZOOM);
  const { x, y } = root.renderedPosition();
  cy.panBy({ x: cy.width() / 2 - x, y: NODE_HEIGHT * READABLE_ZOOM + 24 - y });
}
