// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import cytoscape, { type Core, type NodeSingular } from 'cytoscape';
import {
  bandPositions,
  depthsFrom,
  EDGE_KIND_STYLES,
  frameGraph,
  layoutFor,
  READABLE_ZOOM,
  readGraphTheme,
  structureKey,
  toElements,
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

    const elements = toElements(graph, depthsFrom(graph));

    expect(elements[0].data).toMatchObject({ id: 'root', root: true, archived: false, depth: 0 });
    expect(elements[1].data).toMatchObject({ id: 'x', root: false, archived: true, depth: 1 });
    expect(elements[1].data.label).toBe(`ORCA-x\n${'x'.repeat(29)}…`);
    expect(elements[2]).toEqual({
      group: 'edges',
      data: { id: 'BLOCKS:r1', source: 'x', target: 'root', kind: 'BLOCKS' },
    });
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
    const cy = cytoscape({
      headless: true,
      styleEnabled: true,
      elements: toElements(graph, depths),
    });
    cy.layout(layoutFor(graph, depths)).run();

    const expected = bandPositions(graph, depths);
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
