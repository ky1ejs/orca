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
 * How each kind of link is drawn. Every kind has its own pattern or weight, so
 * no two look alike even before their labels are read. `dash` is the canvas
 * dash pattern in pixels (empty for a solid line), drawn with round caps, so
 * a 0-length dash is a dot. `directed` links get an arrow from the source
 * task to the target, and `width` is the line's width in pixels. Adding a
 * kind to TaskGraphEdgeKind on the backend fails the type check here until it
 * has a style.
 */
export const EDGE_KIND_STYLES: Record<
  TaskGraphEdgeKind,
  { label: string; directed: boolean; dash: readonly number[]; width: number }
> = {
  [TaskGraphEdgeKind.SubTask]: { label: 'Sub-task', directed: true, dash: [], width: 3 },
  [TaskGraphEdgeKind.Blocks]: { label: 'Blocks', directed: true, dash: [], width: 1.5 },
  [TaskGraphEdgeKind.RelatesTo]: {
    label: 'Relates to',
    directed: false,
    dash: [5, 5],
    width: 1.5,
  },
  // Dots.
  [TaskGraphEdgeKind.Duplicates]: {
    label: 'Duplicates',
    directed: true,
    dash: [0, 4.5],
    width: 2,
  },
  // Dash, dot.
  [TaskGraphEdgeKind.CreatedFrom]: {
    label: 'Created from',
    directed: true,
    dash: [7, 5, 0, 5],
    width: 1.5,
  },
};

/** Node size, shared by the stylesheet and the layout. */
const NODE_WIDTH = 200;
const NODE_HEIGHT = 44;
const FONT_SIZE = 11;
const EDGE_FONT_SIZE = 10;
/** A label is drawn on a chip this tall: the text plus the chip's padding. */
const LABEL_HEIGHT = EDGE_FONT_SIZE + 8;
/** The widest task border, which is drawn outside the task's size. */
const NODE_BORDER = 3;
/** Space kept between a label and anything else it might cover, in pixels. */
const LABEL_GAP = 4;
/** A label keeps this far from each end of its link, clear of the arrowhead. */
const LABEL_END_CLEARANCE = 20;
/** Places tried along a link for its label are this far apart. */
const LABEL_STEP = 6;
/**
 * A label on a sloping line sits on it, and its chip hides the line beneath.
 * A label on a near-flat line sits just above it, so the line stays visible.
 */
const SLOPED_LABEL_RAISE = 4;
const FLAT_LABEL_RAISE = EDGE_FONT_SIZE;
/** Two links between the same tasks are drawn as curves this far apart. */
const PARALLEL_SPACING = 28;
/** Labels are drawn from this zoom up; see min-zoomed-font-size. */
export const READABLE_ZOOM = 0.7;
const MIN_ZOOM = 0.1;

/** Tasks per row. Three across fit the task page's graph pane at a readable zoom. */
const COLUMNS = 3;
/** The gap between tasks in a row fits any link label, for links along a row. */
const CELL_WIDTH = NODE_WIDTH + 88;
/** The gap between rows fits a link label and an arrowhead above a task. */
const CELL_HEIGHT = NODE_HEIGHT + 40;
/**
 * A link along a row that would pass behind the tasks between its ends
 * curves over them instead, peaking in the middle of the gap above the row.
 * A curve's control point sits twice as far out as its peak.
 */
const ROW_ARC = 2 * (NODE_HEIGHT / 2 + (CELL_HEIGHT - NODE_HEIGHT) / 2);
/** Extra space between the rows of one distance and the next. */
const BAND_GAP = 48;

/** Titles are cut to this many characters so each fits on one line of its node. */
const TITLE_CHARS = 30;

function nodeLabel(node: TaskGraphNode): string {
  const title =
    node.title.length > TITLE_CHARS ? `${node.title.slice(0, TITLE_CHARS - 1)}…` : node.title;
  return `${node.displayId}${node.isBlocked ? ' · Blocked' : ''}\n${title}`;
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

type Point = { x: number; y: number };
type Positions = Map<string, Point>;
export interface Box {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
}

/** What an edge element carries for the stylesheet. */
interface EdgeData {
  id: string;
  source: string;
  target: string;
  kind: TaskGraphEdgeKind;
  label: string;
  /**
   * How far the link curves to one side of a straight line, as Cytoscape's
   * control-point-distances: positive is to the right of the source-to-target
   * direction as seen on screen, and 0 is straight.
   */
  bend: number;
  /** How far along the link from its source the label sits, in pixels. */
  labelOffset: number;
  /** How far the label moves down from that point (negative is up). */
  labelMarginY: number;
}

/**
 * Cytoscape elements for a graph, with the data the stylesheet and layout
 * read. `positions` are where bandPositions puts each task.
 */
export function toElements(
  graph: TaskGraphData,
  depths: Map<string, number>,
  positions: Positions,
): ElementDefinition[] {
  const nodes: ElementDefinition[] = graph.nodes.map((node) => ({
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
  const placed = placeLabels(graph, positions);
  const edges: ElementDefinition[] = graph.edges.map((edge) => {
    const { bend, offset, marginY } = placed.get(edge.id)!;
    const data: EdgeData = {
      // Starts with the kind and a colon, so it can never equal a task id.
      id: edge.id,
      source: edge.sourceTaskId,
      target: edge.targetTaskId,
      kind: edge.kind,
      label: EDGE_KIND_STYLES[edge.kind].label,
      bend,
      labelOffset: offset,
      labelMarginY: marginY,
    };
    return { group: 'edges', data };
  });
  return [...nodes, ...edges];
}

/** Where a link is drawn and where its label goes. */
interface PlacedLink {
  bend: number;
  /** Distance along the link from its source to the label's centre. */
  offset: number;
  marginY: number;
  /** Where the label's chip is drawn, roughly. */
  box: Box;
}

/** Roughly how wide an edge label is drawn, chip included. */
function labelWidth(text: string): number {
  return text.length * EDGE_FONT_SIZE * 0.6 + 6;
}

/**
 * Chooses how each link is drawn and where its label goes, without drawing
 * anything: the geometry follows how Cytoscape draws a straight or
 * unbundled-bezier edge between same-sized tasks.
 *
 * - A link along a row between tasks that aren't next to each other curves
 *   over the tasks between, so it isn't hidden behind them.
 * - Two or more links between the same tasks curve apart.
 * - Each label slides along its own link to the first place that covers no
 *   task and no label placed before it, so it always stays on its line. A
 *   link between rows starts from its lower end, where links into a task
 *   fan out; a link along a row starts from its middle. The links with the
 *   fewest free places choose first.
 */
export function placeLabels(graph: TaskGraphData, positions: Positions): Map<string, PlacedLink> {
  const at = (id: string) => positions.get(id) ?? { x: 0, y: 0 };
  const taskBoxes = [...positions.values()].map((p) =>
    grow(
      {
        x1: p.x - NODE_WIDTH / 2,
        y1: p.y - NODE_HEIGHT / 2,
        x2: p.x + NODE_WIDTH / 2,
        y2: p.y + NODE_HEIGHT / 2,
      },
      NODE_BORDER + LABEL_GAP / 2,
    ),
  );
  const tasks = new BoxGrid(taskBoxes);
  const bends = linkBends(graph, positions);

  const links = graph.edges.map((edge, order) => {
    const source = at(edge.sourceTaskId);
    const target = at(edge.targetTaskId);
    const bend = bends.get(edge.id) ?? 0;
    const path = linkPath(source, target, bend);
    const width = labelWidth(EDGE_KIND_STYLES[edge.kind].label);
    const ends = { first: LABEL_END_CLEARANCE, last: path.length - LABEL_END_CLEARANCE };
    const offsets: number[] = [];
    if (ends.last <= ends.first) offsets.push(path.length / 2);
    else {
      for (let d = ends.first; d < ends.last; d += LABEL_STEP) offsets.push(d);
      offsets.push(ends.last, path.length / 2);
    }
    // Lower end first for a link between rows, the middle first along a row.
    const rank =
      source.y === target.y
        ? (d: number) => Math.abs(d - path.length / 2)
        : source.y > target.y
          ? (d: number) => d
          : (d: number) => path.length - d;
    offsets.sort((a, b) => rank(a) - rank(b));
    const candidates = offsets.map((offset) => {
      const { point, flat } = path.at(offset);
      const marginY = -(flat ? FLAT_LABEL_RAISE : SLOPED_LABEL_RAISE);
      const cy = point.y + marginY;
      const box = {
        x1: point.x - width / 2,
        y1: cy - LABEL_HEIGHT / 2,
        x2: point.x + width / 2,
        y2: cy + LABEL_HEIGHT / 2,
      };
      return { offset, marginY, box, onTasks: tasks.overlap(box) };
    });
    const clear = candidates.filter((c) => c.onTasks === 0);
    return { id: edge.id, bend, order, candidates, clear };
  });

  const labels = new BoxGrid([]);
  const placed = new Map<string, PlacedLink>();
  links.sort((a, b) => a.clear.length - b.clear.length || a.order - b.order);
  for (const link of links) {
    const pool = link.clear.length ? link.clear : link.candidates;
    let best = pool[0];
    let bestCost = Infinity;
    for (const candidate of pool) {
      const cost = candidate.onTasks + labels.overlap(candidate.box);
      if (cost < bestCost) [best, bestCost] = [candidate, cost];
      if (cost === 0) break;
    }
    labels.add(grow(best.box, LABEL_GAP / 2));
    placed.set(link.id, {
      bend: link.bend,
      offset: Math.round(best.offset),
      marginY: best.marginY,
      box: best.box,
    });
  }
  return placed;
}

/**
 * How far each link curves. Links between the same two tasks spread out
 * either side of the straight line, and a link along a row that skips a task
 * curves up over it.
 */
function linkBends(graph: TaskGraphData, positions: Positions): Map<string, number> {
  const pairs = new Map<string, TaskGraphData['edges']>();
  for (const edge of graph.edges) {
    const key = [edge.sourceTaskId, edge.targetTaskId].sort().join('\n');
    pairs.set(key, [...(pairs.get(key) ?? []), edge]);
  }
  const bends = new Map<string, number>();
  for (const [key, edges] of pairs) {
    const [a, b] = key.split('\n').map((id) => positions.get(id) ?? { x: 0, y: 0 });
    const skipsATask = a.y === b.y && Math.abs(a.x - b.x) > CELL_WIDTH * 1.5;
    // Bends in the a-to-b direction; for a pair along a row, positive is up.
    const up = a.y === b.y ? Math.sign(b.x - a.x) * -1 : 1;
    edges.forEach((edge, i) => {
      const along = skipsATask
        ? up * (ROW_ARC + i * PARALLEL_SPACING)
        : (i - (edges.length - 1) / 2) * PARALLEL_SPACING;
      const forwards = edge.sourceTaskId === key.split('\n')[0];
      bends.set(edge.id, (forwards ? along : -along) || 0);
    });
  }
  return bends;
}

/**
 * The path Cytoscape draws for a link: a quadratic curve from the source
 * task's border to the target's, through a control point `bend` to the right
 * of the midpoint (straight when 0). `at` finds the point a distance along it.
 */
function linkPath(source: Point, target: Point, bend: number) {
  const dx = target.x - source.x;
  const dy = target.y - source.y;
  const length = Math.hypot(dx, dy) || 1;
  const control = {
    x: (source.x + target.x) / 2 - (dy / length) * bend,
    y: (source.y + target.y) / 2 + (dx / length) * bend,
  };
  const start = toBorder(source, control);
  const end = toBorder(target, control);
  const SAMPLES = 48;
  const points: Point[] = [];
  for (let i = 0; i <= SAMPLES; i++) {
    const t = i / SAMPLES;
    const u = 1 - t;
    points.push({
      x: u * u * start.x + 2 * u * t * control.x + t * t * end.x,
      y: u * u * start.y + 2 * u * t * control.y + t * t * end.y,
    });
  }
  const distances = [0];
  for (let i = 1; i < points.length; i++) {
    distances.push(
      distances[i - 1] + Math.hypot(points[i].x - points[i - 1].x, points[i].y - points[i - 1].y),
    );
  }
  return {
    length: distances[SAMPLES],
    at(distance: number) {
      let i = 1;
      while (i < SAMPLES && distances[i] < distance) i++;
      const [p, q] = [points[i - 1], points[i]];
      const span = distances[i] - distances[i - 1] || 1;
      const f = Math.min(1, Math.max(0, (distance - distances[i - 1]) / span));
      const point = { x: p.x + (q.x - p.x) * f, y: p.y + (q.y - p.y) * f };
      // Near-flat: under about 20 degrees from horizontal.
      const flat = Math.abs(q.y - p.y) < 0.36 * Math.abs(q.x - p.x);
      return { point, flat };
    },
  };
}

/** Where a line from a task's centre towards `towards` leaves the task. */
function toBorder(centre: Point, towards: Point): Point {
  const dx = towards.x - centre.x;
  const dy = towards.y - centre.y;
  const scale = Math.min(
    dx ? NODE_WIDTH / 2 / Math.abs(dx) : Infinity,
    dy ? NODE_HEIGHT / 2 / Math.abs(dy) : Infinity,
  );
  if (!Number.isFinite(scale)) return centre;
  return { x: centre.x + dx * scale, y: centre.y + dy * scale };
}

function grow(box: Box, by: number): Box {
  return { x1: box.x1 - by, y1: box.y1 - by, x2: box.x2 + by, y2: box.y2 + by };
}

function overlapArea(a: Box, b: Box): number {
  const w = Math.min(a.x2, b.x2) - Math.max(a.x1, b.x1);
  const h = Math.min(a.y2, b.y2) - Math.max(a.y1, b.y1);
  return w > 0 && h > 0 ? w * h : 0;
}

/** Boxes filed by grid cell, so finding what a box covers stays cheap on big graphs. */
class BoxGrid {
  private static readonly CELL = 128;
  private readonly cells = new Map<string, Box[]>();

  constructor(boxes: Box[]) {
    for (const box of boxes) this.add(box);
  }

  add(box: Box) {
    for (const key of this.keys(box)) {
      const cell = this.cells.get(key);
      if (cell) cell.push(box);
      else this.cells.set(key, [box]);
    }
  }

  /** The area of `box` covered by the boxes filed, counting each box once. */
  overlap(box: Box): number {
    const seen = new Set<Box>();
    let area = 0;
    for (const key of this.keys(box)) {
      for (const other of this.cells.get(key) ?? []) {
        if (seen.has(other)) continue;
        seen.add(other);
        area += overlapArea(box, other);
      }
    }
    return area;
  }

  private *keys(box: Box) {
    const c = BoxGrid.CELL;
    for (let x = Math.floor(box.x1 / c); x <= Math.floor(box.x2 / c); x++) {
      for (let y = Math.floor(box.y1 / c); y <= Math.floor(box.y2 / c); y++) yield `${x},${y}`;
    }
  }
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
  edge: ['--fg-muted', '#8d8d8b'],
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
      'line-style': s.dash.length ? 'dashed' : 'solid',
      ...(s.dash.length ? { 'line-dash-pattern': [...s.dash] } : {}),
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
        // placeLabels models this geometry: straight, or curved where `bend`
        // says (below).
        'curve-style': 'straight',
        'arrow-scale': 0.9,
        'line-cap': 'round',
        'source-label': 'data(label)',
        'source-text-offset': 'data(labelOffset)',
        'source-text-margin-y': 'data(labelMarginY)',
        color: theme.fgMuted,
        'font-size': EDGE_FONT_SIZE,
        // Each label sits on a chip that hides the line under it.
        'text-background-color': theme.surfaceRaised,
        'text-background-opacity': 1,
        'text-background-shape': 'round-rectangle',
        'text-background-padding': '2px',
        'min-zoomed-font-size': Math.floor(EDGE_FONT_SIZE * READABLE_ZOOM),
      },
    },
    ...edgeStyles,
    {
      selector: 'edge[bend != 0]',
      style: {
        'curve-style': 'unbundled-bezier',
        'control-point-distances': 'data(bend)',
        'control-point-weights': 0.5,
      },
    },
    { selector: 'node.hover', style: { 'border-color': theme.accent } },
    {
      selector: 'edge.hover',
      style: {
        'line-color': theme.accent,
        'target-arrow-color': theme.accent,
        color: theme.accent,
        // In front of the other links, so its label shows whole.
        'z-index': 1,
      },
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
export function bandPositions(graph: TaskGraphData, depths: Map<string, number>): Positions {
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

  const positions: Positions = new Map();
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

export function layoutFor(positions: Positions): LayoutOptions {
  return {
    name: 'preset',
    positions: Object.fromEntries(positions),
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
