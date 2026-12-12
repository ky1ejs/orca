import { useEffect, useRef } from 'react';
import cytoscape, { type Core } from 'cytoscape';
import { onColorSchemeChange } from '../../../utils/color-scheme.js';
import {
  bandPositions,
  depthsFrom,
  frameGraph,
  graphStylesheet,
  layoutFor,
  readGraphTheme,
  sameTheme,
  structureKey,
  toElements,
  type TaskGraphData,
} from './graph-elements.js';

/**
 * Past this many elements, the canvas draws a still image of the graph while
 * it is panned or zoomed, and hides links until the gesture ends.
 */
const LARGE_GRAPH_ELEMENTS = 400;

interface TaskGraphCanvasProps {
  graph: TaskGraphData;
  onOpenTask: (taskId: string) => void;
}

/**
 * Draws a task graph on a canvas with Cytoscape. Loaded on demand, so
 * Cytoscape stays out of the app's main bundle.
 */
export function TaskGraphCanvas({ graph, onOpenTask }: TaskGraphCanvasProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const cyRef = useRef<Core | null>(null);
  const structureRef = useRef<string | null>(null);
  const onOpenTaskRef = useRef(onOpenTask);

  useEffect(() => {
    onOpenTaskRef.current = onOpenTask;
  }, [onOpenTask]);

  const large = graph.nodes.length + graph.edges.length > LARGE_GRAPH_ELEMENTS;

  // Cytoscape reads its rendering options once, so the instance is rebuilt
  // when a graph crosses the size limit. Otherwise it lives as long as the tab.
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    let theme = readGraphTheme(container);
    const cy = cytoscape({
      container,
      style: graphStylesheet(theme),
      maxZoom: 2.5,
      boxSelectionEnabled: false,
      selectionType: 'single',
      textureOnViewport: large,
      hideEdgesOnViewport: large,
    });
    cyRef.current = cy;

    cy.on('tap', 'node', (event) => {
      if (!event.target.data('root')) onOpenTaskRef.current(event.target.id() as string);
    });
    cy.on('mouseover', 'node', (event) => {
      event.target.addClass('hover');
      event.target.connectedEdges().addClass('hover');
      container.style.cursor = event.target.data('root') ? 'default' : 'pointer';
    });
    cy.on('mouseout', 'node', (event) => {
      event.target.removeClass('hover');
      event.target.connectedEdges().removeClass('hover');
      container.style.cursor = '';
    });
    // A hovered link comes to the front, so a label partly hidden by another
    // link's shows whole.
    cy.on('mouseover', 'edge', (event) => event.target.addClass('hover'));
    cy.on('mouseout', 'edge', (event) => event.target.removeClass('hover'));

    // Follow light and dark mode. Other class changes on <html> also land
    // here, so the stylesheet is only replaced when a colour changed.
    const stopColorScheme = onColorSchemeChange(() => {
      const next = readGraphTheme(container);
      if (sameTheme(next, theme)) return;
      theme = next;
      cy.style(graphStylesheet(theme));
    });

    // Keep the graph in view when the pane changes size.
    let resizeFrame: number | null = null;
    const resizeObserver = new ResizeObserver(() => {
      if (resizeFrame !== null) cancelAnimationFrame(resizeFrame);
      resizeFrame = requestAnimationFrame(() => {
        resizeFrame = null;
        cy.resize();
      });
    });
    resizeObserver.observe(container);

    return () => {
      stopColorScheme();
      resizeObserver.disconnect();
      if (resizeFrame !== null) cancelAnimationFrame(resizeFrame);
      cy.destroy();
      cyRef.current = null;
      structureRef.current = null;
    };
  }, [large]);

  useEffect(() => {
    const cy = cyRef.current;
    if (!cy) return;
    const depths = depthsFrom(graph);
    const positions = bandPositions(graph, depths);
    const elements = toElements(graph, depths, positions);
    const structure = structureKey(graph);

    if (structure === structureRef.current) {
      // Same tasks and links: update the nodes whose label, status or
      // archived state changed, so an edit doesn't move anything on screen.
      // A link's data follows from the structure, so links are left alone.
      cy.batch(() => {
        for (const { group, data } of elements) {
          if (group !== 'nodes') continue;
          const node = cy.getElementById(data.id as string);
          for (const field of ['label', 'status', 'archived'] as const) {
            if (node.data(field) !== data[field]) node.data(field, data[field]);
          }
        }
      });
      return;
    }

    structureRef.current = structure;
    cy.batch(() => {
      cy.elements().remove();
      cy.add(elements);
    });
    cy.layout(layoutFor(positions)).run();
    frameGraph(cy, cy.getElementById(graph.rootTaskId));
  }, [graph, large]);

  // Cytoscape's unlayered `position: relative` on its container beats
  // Tailwind's `absolute`, so the container fills a positioned wrapper
  // instead; see "Library elements and Tailwind" in web/CLAUDE.md.
  return (
    <div className="absolute inset-0" aria-hidden="true">
      <div ref={containerRef} className="h-full w-full" data-testid="task-graph-canvas" />
    </div>
  );
}
