// @vitest-environment jsdom
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { cleanup, render } from '@testing-library/react';
import type { Core, CytoscapeOptions } from 'cytoscape';
import { TaskGraphCanvas } from './TaskGraphCanvas.js';
import type { TaskGraphData } from './graph-elements.js';
import {
  TaskGraphEdgeKind,
  TaskPriority,
  TaskStatus,
} from '../../../graphql/__generated__/generated.js';

// jsdom has no canvas, so each instance runs headless, and the options the
// component asked for are kept to check.
const instances: { cy: Core; options: CytoscapeOptions }[] = [];
vi.mock('cytoscape', async (importOriginal) => {
  const actual = (await importOriginal<{ default: (options: CytoscapeOptions) => Core }>()).default;
  return {
    default: (options: CytoscapeOptions) => {
      const cy = actual({ ...options, container: undefined, headless: true, styleEnabled: true });
      vi.spyOn(cy, 'layout');
      instances.push({ cy, options });
      return cy;
    },
  };
});

beforeAll(() => {
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      disconnect() {}
    },
  );
});

afterEach(() => {
  cleanup();
  instances.length = 0;
});

function graph(width: number, title = 'Task'): TaskGraphData {
  const node = (id: string) => ({
    __typename: 'Task' as const,
    id,
    displayId: `ORCA-${id}`,
    title: `${title} ${id}`,
    status: TaskStatus.Todo,
    isBlocked: false,
    priority: TaskPriority.None,
    archivedAt: null,
  });
  return {
    __typename: 'TaskGraph',
    rootTaskId: 'root',
    truncated: false,
    nodes: [node('root'), ...Array.from({ length: width }, (_, i) => node(`t${i}`))],
    edges: Array.from({ length: width }, (_, i) => ({
      __typename: 'TaskGraphEdge' as const,
      id: `RELATES_TO:r${i}`,
      kind: TaskGraphEdgeKind.RelatesTo,
      sourceTaskId: 'root',
      targetTaskId: `t${i}`,
    })),
  };
}

const current = () => instances[instances.length - 1];

describe('TaskGraphCanvas', () => {
  it('draws the tasks and links and lays them out once', () => {
    render(<TaskGraphCanvas graph={graph(3)} onOpenTask={() => {}} />);

    const { cy } = current();
    expect(cy.nodes()).toHaveLength(4);
    expect(cy.edges()).toHaveLength(3);
    expect(cy.layout).toHaveBeenCalledTimes(1);
  });

  it('updates an edited task in place, without moving anything', () => {
    const view = render(<TaskGraphCanvas graph={graph(3)} onOpenTask={() => {}} />);
    const { cy } = current();
    const before = cy.getElementById('t1').position();

    view.rerender(<TaskGraphCanvas graph={graph(3, 'Renamed')} onOpenTask={() => {}} />);

    expect(instances).toHaveLength(1);
    expect(cy.getElementById('t1').data('label')).toContain('Renamed t1');
    expect(cy.getElementById('t1').position()).toEqual(before);
    expect(cy.layout).toHaveBeenCalledTimes(1);
  });

  it('marks a task blocked, and clears it, in place', () => {
    const blocked = graph(3);
    blocked.nodes[1].isBlocked = true;
    const view = render(<TaskGraphCanvas graph={blocked} onOpenTask={() => {}} />);
    const label = () => current().cy.getElementById('t0').data('label');
    expect(label()).toBe('ORCA-t0 · Blocked\nTask t0');

    view.rerender(<TaskGraphCanvas graph={graph(3)} onOpenTask={() => {}} />);

    expect(label()).toBe('ORCA-t0\nTask t0');
    expect(current().cy.layout).toHaveBeenCalledTimes(1);
  });

  it('lays the graph out again when its links change', () => {
    const view = render(<TaskGraphCanvas graph={graph(3)} onOpenTask={() => {}} />);
    const { cy } = current();

    view.rerender(<TaskGraphCanvas graph={graph(4)} onOpenTask={() => {}} />);

    expect(cy.nodes()).toHaveLength(5);
    expect(cy.layout).toHaveBeenCalledTimes(2);
  });

  it('starts a new canvas that draws more cheaply once the graph grows past 400 elements', () => {
    const view = render(<TaskGraphCanvas graph={graph(3)} onOpenTask={() => {}} />);
    const small = current();
    expect(small.options.textureOnViewport).toBe(false);

    view.rerender(<TaskGraphCanvas graph={graph(250)} onOpenTask={() => {}} />);

    const large = current();
    expect(instances).toHaveLength(2);
    expect(small.cy.destroyed()).toBe(true);
    expect(large.options.textureOnViewport).toBe(true);
    expect(large.options.hideEdgesOnViewport).toBe(true);
    expect(large.cy.nodes()).toHaveLength(251);
  });

  it('opens a linked task when it is tapped, but not the root', () => {
    const onOpenTask = vi.fn();
    render(<TaskGraphCanvas graph={graph(2)} onOpenTask={onOpenTask} />);
    const { cy } = current();

    cy.getElementById('root').emit('tap');
    cy.getElementById('t0').emit('tap');

    expect(onOpenTask).toHaveBeenCalledTimes(1);
    expect(onOpenTask).toHaveBeenCalledWith('t0');
  });
});
