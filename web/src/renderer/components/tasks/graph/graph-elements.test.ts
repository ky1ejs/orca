// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import cytoscape from 'cytoscape';
import {
  depthsFrom,
  EDGE_KIND_STYLES,
  graphStylesheet,
  layoutFor,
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

describe('layoutFor', () => {
  function runLayout(graph: TaskGraphData) {
    const depths = depthsFrom(graph);
    const cy = cytoscape({
      headless: true,
      styleEnabled: true,
      elements: toElements(graph, depths),
    });
    cy.style(graphStylesheet(readGraphTheme(document.documentElement)));
    cy.layout(layoutFor(depths, cy.getElementById(graph.rootTaskId))).run();
    return cy;
  }

  it('lays a narrow graph out in rows by distance from the root', () => {
    const graph = fan(3);
    const cy = runLayout(graph);

    expect(layoutFor(depthsFrom(graph), 'root').name).toBe('breadthfirst');
    const y = (id: string) => cy.getElementById(id).position().y;
    expect(new Set(['a0', 'a1', 'a2'].map(y)).size).toBe(1);
    expect(new Set(['b0', 'b1', 'b2'].map(y)).size).toBe(1);
    expect(y('root')).toBeLessThan(y('a0'));
    expect(y('a0')).toBeLessThan(y('b0'));
    cy.destroy();
  });

  it('puts a wide graph in rings around the root', () => {
    const graph = fan(40);
    const cy = runLayout(graph);

    expect(layoutFor(depthsFrom(graph), 'root').name).toBe('concentric');
    const center = cy.getElementById('root').position();
    const distance = (id: string) => {
      const p = cy.getElementById(id).position();
      return Math.hypot(p.x - center.x, p.y - center.y);
    };
    const nearest = Math.max(...Array.from({ length: 40 }, (_, i) => distance(`a${i}`)));
    const farthest = Math.min(...Array.from({ length: 40 }, (_, i) => distance(`b${i}`)));
    expect(nearest).toBeLessThan(farthest);
    cy.destroy();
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
