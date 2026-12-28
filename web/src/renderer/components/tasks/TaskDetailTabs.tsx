import type { KeyboardEvent } from 'react';
import type { TaskTab } from '../../navigation/routes.js';

export type TaskDetailTab = TaskTab;

const TABS: { id: TaskDetailTab; label: string }[] = [
  { id: 'details', label: 'Details' },
  { id: 'graph', label: 'Graph' },
];

export const tabId = (tab: TaskDetailTab) => `task-detail-tab-${tab}`;
export const panelId = (tab: TaskDetailTab) => `task-detail-panel-${tab}`;

interface TaskDetailTabsProps {
  selected: TaskDetailTab;
  onSelect: (tab: TaskDetailTab) => void;
}

/** Tabs that switch the task page's main column. Arrow keys move between them. */
export function TaskDetailTabs({ selected, onSelect }: TaskDetailTabsProps) {
  const handleKeyDown = (event: KeyboardEvent, index: number) => {
    let next: number | null = null;
    if (event.key === 'ArrowRight') next = (index + 1) % TABS.length;
    if (event.key === 'ArrowLeft') next = (index - 1 + TABS.length) % TABS.length;
    if (event.key === 'Home') next = 0;
    if (event.key === 'End') next = TABS.length - 1;
    if (next === null) return;
    event.preventDefault();
    onSelect(TABS[next].id);
    document.getElementById(tabId(TABS[next].id))?.focus();
  };

  return (
    <div role="tablist" aria-label="Task views" className="flex gap-1 border-b border-edge-subtle">
      {TABS.map((tab, index) => {
        const isSelected = tab.id === selected;
        return (
          <button
            key={tab.id}
            type="button"
            role="tab"
            id={tabId(tab.id)}
            aria-selected={isSelected}
            aria-controls={panelId(tab.id)}
            tabIndex={isSelected ? 0 : -1}
            onClick={() => onSelect(tab.id)}
            onKeyDown={(event) => handleKeyDown(event, index)}
            className={`-mb-px px-3 py-2 text-label-md touch:min-h-11 border-b-2 transition-colors ${
              isSelected ? 'border-fg text-fg' : 'border-transparent text-fg-muted hover:text-fg'
            }`}
            data-testid={tabId(tab.id)}
          >
            {tab.label}
          </button>
        );
      })}
    </div>
  );
}
