// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import cytoscape, { type Core, type NodeSingular } from 'cytoscape';
import {
  bandPositions,
  depthsFrom,
  EDGE_KIND_STYLES,
  frameGraph,
  layoutFor,
  placeLabels,
  READABLE_ZOOM,
  readGraphTheme,
  structureKey,
  toElements,
  type Box,
  type TaskGraphData,
} from './graph-elements.js';
import {
  TaskGraphEdgeKind,
  TaskPriority,
  TaskStatus,
} from '../../../graphql/__generated__/generated.js';

function node(id: string, extra: Partial<TaskGraphData['nodes'][number]> = {}) {
  return {
    __typename: 'Task' as const,
    id,
    displayId: `ORCA-${id}`,
    title: `Task ${id}`,
    status: TaskStatus.Todo,
    isBlocked: false,
    priority: TaskPriority.None,
    archivedAt: null,
    ...extra,
  };
}

function edge(id: string, kind: TaskGraphEdgeKind, sourceTaskId: string, targetTaskId: string) {
  return {
    __typename: 'TaskGraphEdge' as const,
    id: `${kind}:${id}`,
    kind,
    sourceTaskId,
    targetTaskId,
  };
}

/** A root with `width` tasks one link away, each with one task behind it. */
function fan(width: number): TaskGraphData {
  const nodes = [node('root')];
  const edges = [];
  for (let i = 0; i < width; i++) {
    nodes.push(node(`a${i}`), node(`b${i}`));
    edges.push(
      edge(`ra${i}`, TaskGraphEdgeKind.RelatesTo, 'root', `a${i}`),
      edge(`ab${i}`, TaskGraphEdgeKind.Blocks, `a${i}`, `b${i}`),
    );
  }
  return { __typename: 'TaskGraph', rootTaskId: 'root', truncated: false, nodes, edges };
}

describe('toElements', () => {
  it('turns tasks into nodes and links into edges that keep their direction', () => {
    const graph: TaskGraphData = {
      __typename: 'TaskGraph',
      rootTaskId: 'root',
      truncated: false,
      nodes: [
        node('root'),
        node('x', { title: 'x'.repeat(60), archivedAt: '2026-12-01T00:00:00Z' }),
      ],
      edges: [edge('r1', TaskGraphEdgeKind.Blocks, 'x', 'root')],
    };

    const depths = depthsFrom(graph);
    const elements = toElements(graph, depths, bandPositions(graph, depths));

    expect(elements[0].data).toMatchObject({ id: 'root', root: true, archived: false, depth: 0 });
    expect(elements[1].data).toMatchObject({ id: 'x', root: false, archived: true, depth: 1 });
    expect(elements[1].data.label).toBe(`ORCA-x\n${'x'.repeat(29)}…`);
    expect(elements[2]).toEqual({
      group: 'edges',
      data: {
        id: 'BLOCKS:r1',
        source: 'x',
        target: 'root',
        kind: 'BLOCKS',
        label: 'Blocks',
        bend: 0,
        // Near x, the lower task, clear of the arrowhead at root.
        labelOffset: 20,
        labelMarginY: -4,
      },
    });
  });
});

describe('placeLabels', () => {
  const graphOf = (ids: string[], edges: ReturnType<typeof edge>[]): TaskGraphData => ({
    __typename: 'TaskGraph',
    rootTaskId: ids[0],
    truncated: false,
    nodes: ids.map((id) => node(id)),
    edges,
  });
  const place = (graph: TaskGraphData) => {
    const positions = bandPositions(graph, depthsFrom(graph));
    return { positions, placed: placeLabels(graph, positions) };
  };
  const overlap = (a: Box, b: Box) =>
    Math.max(0, Math.min(a.x2, b.x2) - Math.max(a.x1, b.x1)) *
    Math.max(0, Math.min(a.y2, b.y2) - Math.max(a.y1, b.y1));
  /** Every label clears every task and every other label. */
  const expectClear = ({ positions, placed }: ReturnType<typeof place>) => {
    const tasks = [...positions].map(([id, p]) => ({
      id,
      box: { x1: p.x - 103, y1: p.y - 25, x2: p.x + 103, y2: p.y + 25 },
    }));
    const labels = [...placed].map(([id, { box }]) => ({ id, box }));
    for (const [i, a] of labels.entries()) {
      for (const b of labels.slice(i + 1))
        expect(overlap(a.box, b.box), `${a.id}, ${b.id}`).toBe(0);
      for (const t of tasks) expect(overlap(a.box, t.box), `${a.id} on ${t.id}`).toBe(0);
    }
  };

  it('labels a link between rows by its lower task, and a link along a row at its middle', () => {
    const graph = graphOf(
      ['root', 'a', 'b'],
      [
        edge('down', TaskGraphEdgeKind.SubTask, 'root', 'a'),
        edge('up', TaskGraphEdgeKind.Duplicates, 'b', 'root'),
        edge('along', TaskGraphEdgeKind.Blocks, 'a', 'b'),
      ],
    );
    const { positions, placed } = place(graph);
    const a = positions.get('a')!;
    const b = positions.get('b')!;

    // Each label sits just above its lower task: a and b are on one row.
    for (const id of ['SUB_TASK:down', 'DUPLICATES:up']) {
      const { box } = placed.get(id)!;
      expect(box.y2).toBeLessThan(a.y - 22);
      expect(box.y2).toBeGreaterThan(a.y - 60);
    }
    // The link along the row is straight, labelled between a and b, above the line.
    const along = placed.get('BLOCKS:along')!;
    expect(along.bend).toBe(0);
    expect((along.box.x1 + along.box.x2) / 2).toBeCloseTo((a.x + b.x) / 2, 0);
    expect(along.box.y2).toBeLessThan(a.y);
    expectClear({ positions, placed });
  });

  it('curves a link along a row over the task between its ends', () => {
    const graph = graphOf(
      ['root', 'a', 'b', 'c'],
      [
        edge('ra', TaskGraphEdgeKind.SubTask, 'root', 'a'),
        edge('rb', TaskGraphEdgeKind.SubTask, 'root', 'b'),
        edge('rc', TaskGraphEdgeKind.SubTask, 'root', 'c'),
        edge('ac', TaskGraphEdgeKind.RelatesTo, 'a', 'c'),
        edge('ca', TaskGraphEdgeKind.Blocks, 'c', 'a'),
      ],
    );
    const result = place(graph);
    const ac = result.placed.get('RELATES_TO:ac')!;
    const ca = result.placed.get('BLOCKS:ca')!;

    // a is left of c, so a bend up is negative from a and positive from c,
    // and the second link between them curves further out.
    expect(ac.bend).toBeLessThan(0);
    expect(ca.bend).toBeGreaterThan(-ac.bend);
    expectClear(result);
  });

  it('curves two links between the same tasks apart', () => {
    const graph = graphOf(
      ['root', 'x'],
      [
        edge('one', TaskGraphEdgeKind.Blocks, 'root', 'x'),
        edge('two', TaskGraphEdgeKind.Duplicates, 'x', 'root'),
      ],
    );
    const result = place(graph);
    // Opposite directions, so the same bend number curves them to opposite sides.
    expect(result.placed.get('BLOCKS:one')!.bend).toBe(result.placed.get('DUPLICATES:two')!.bend);
    expect(result.placed.get('BLOCKS:one')!.bend).not.toBe(0);
    expectClear(result);
  });

  it('keeps the labels of many links into neighbouring tasks clear of each other', () => {
    const above = ['p1', 'p2', 'p3', 'p4'];
    const below = ['x', 'y', 'z'];
    const kinds = Object.values(TaskGraphEdgeKind);
    const graph = graphOf(
      ['root', ...above, ...below],
      [
        ...above.map((p) => edge(`r${p}`, TaskGraphEdgeKind.SubTask, 'root', p)),
        ...below.flatMap((t, i) =>
          above.map((p, j) => edge(`${p}${t}`, kinds[(i + j) % kinds.length], t, p)),
        ),
      ],
    );
    expectClear(place(graph));
  });

  it('places the labels of a big graph quickly', () => {
    const graph = fan(60);
    for (let i = 0; i < 59; i++) {
      graph.edges.push(edge(`x${i}`, TaskGraphEdgeKind.RelatesTo, `b${i}`, `a${i + 1}`));
    }
    const started = performance.now();
    place(graph);
    expect(performance.now() - started).toBeLessThan(500);
  });
});

describe('depthsFrom', () => {
  it('counts links from the root whichever way they point, taking the shortest path', () => {
    const graph = fan(2);
    graph.edges.push(edge('short', TaskGraphEdgeKind.Blocks, 'b1', 'root'));

    expect(Object.fromEntries(depthsFrom(graph))).toEqual({
      root: 0,
      a0: 1,
      a1: 1,
      b0: 2,
      b1: 1,
    });
  });
});

describe('structureKey', () => {
  it('ignores titles, statuses and order, and changes when a link is added', () => {
    const graph = fan(2);
    const renamed: TaskGraphData = {
      ...graph,
      nodes: [...graph.nodes]
        .reverse()
        .map((n) => ({ ...n, title: 'renamed', status: TaskStatus.Done })),
    };
    const linked: TaskGraphData = {
      ...graph,
      edges: [...graph.edges, edge('new', TaskGraphEdgeKind.RelatesTo, 'a0', 'a1')],
    };

    expect(structureKey(renamed)).toBe(structureKey(graph));
    expect(structureKey(linked)).not.toBe(structureKey(graph));
  });
});

describe('EDGE_KIND_STYLES', () => {
  it('styles every kind of link', () => {
    expect(Object.keys(EDGE_KIND_STYLES).sort()).toEqual(Object.values(TaskGraphEdgeKind).sort());
  });

  it('gives no two kinds the same line or label', () => {
    const styles = Object.values(EDGE_KIND_STYLES);
    const lines = new Set(styles.map((s) => `${s.dash.join(',')}|${s.width}`));
    const labels = new Set(styles.map((s) => s.label));
    expect(lines.size).toBe(styles.length);
    expect(labels.size).toBe(styles.length);
  });
});

describe('bandPositions', () => {
  const positionsOf = (graph: TaskGraphData) => bandPositions(graph, depthsFrom(graph));

  it('puts tasks in bands below the root, closest first', () => {
    const positions = positionsOf(fan(3));
    const y = (id: string) => positions.get(id)!.y;

    expect(new Set(['a0', 'a1', 'a2'].map(y)).size).toBe(1);
    expect(new Set(['b0', 'b1', 'b2'].map(y)).size).toBe(1);
    expect(y('root')).toBeLessThan(y('a0'));
    expect(y('a0')).toBeLessThan(y('b0'));
  });

  it('keeps a wide hop narrow by wrapping it onto rows', () => {
    const positions = positionsOf(fan(300));
    const xs = [...positions.values()].map((p) => p.x);
    const width = Math.max(...xs) - Math.min(...xs);
    const rowsOfA = new Set(Array.from({ length: 300 }, (_, i) => positions.get(`a${i}`)!.y));

    expect(new Set(xs).size).toBe(3);
    expect(width).toBeLessThan(600);
    expect(rowsOfA.size).toBe(100);
    // Every task in the second hop sits below every task in the first.
    const lowestA = Math.max(...rowsOfA);
    const highestB = Math.min(...Array.from({ length: 300 }, (_, i) => positions.get(`b${i}`)!.y));
    expect(highestB).toBeGreaterThan(lowestA);
  });

  it('gives every task its own place', () => {
    const positions = positionsOf(fan(40));
    const places = new Set([...positions.values()].map((p) => `${p.x},${p.y}`));
    expect(places.size).toBe(positions.size);
    expect(positions.size).toBe(81);
  });

  it('runs as a Cytoscape layout', () => {
    const graph = fan(3);
    const depths = depthsFrom(graph);
    const expected = bandPositions(graph, depths);
    const cy = cytoscape({
      headless: true,
      styleEnabled: true,
      elements: toElements(graph, depths, expected),
    });
    cy.layout(layoutFor(expected)).run();

    for (const id of ['root', 'a1', 'b2']) {
      expect(cy.getElementById(id).position()).toEqual(expected.get(id));
    }
    cy.destroy();
  });
});

describe('frameGraph', () => {
  function fakeCy(fitZoom: number) {
    let zoom = fitZoom;
    let minZoom = 0;
    const panBy = vi.fn();
    const cy = {
      zoom: (value?: number) => (value === undefined ? zoom : void (zoom = value)),
      minZoom: (value: number) => void (minZoom = value),
      width: () => 800,
      panBy,
    } as unknown as Core;
    const root = { renderedPosition: () => ({ x: 100, y: 300 }) } as unknown as NodeSingular;
    return { cy, root, panBy, zoom: () => zoom, minZoom: () => minZoom };
  }

  it('leaves a graph that fits at a readable zoom as fitted', () => {
    const view = fakeCy(1);
    frameGraph(view.cy, view.root);

    expect(view.zoom()).toBe(1);
    expect(view.panBy).not.toHaveBeenCalled();
  });

  it('shows a big graph at a readable zoom and lets the reader zoom out to all of it', () => {
    const view = fakeCy(0.02);
    frameGraph(view.cy, view.root);

    expect(view.zoom()).toBe(READABLE_ZOOM);
    expect(view.minZoom()).toBe(0.02);
    // The root moves to the top centre of the pane.
    const { x, y } = view.panBy.mock.calls[0][0];
    expect(100 + x).toBe(400);
    expect(300 + y).toBeLessThan(100);
  });
});

describe('readGraphTheme', () => {
  it('uses the app colours, and a fallback for any colour Cytoscape cannot read', () => {
    const element = document.createElement('div');
    element.style.setProperty('--fg', '#123456');
    element.style.setProperty('--info-text', 'oklch(70% 0.1 240)');
    document.body.appendChild(element);

    const theme = readGraphTheme(element);

    expect(theme.fg).toBe('#123456');
    expect(theme.status[TaskStatus.InProgress]).toBe('#7dd3fc');
    element.remove();
  });
});
