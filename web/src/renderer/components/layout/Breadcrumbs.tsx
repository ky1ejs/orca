import { useNavigation } from '../../navigation/context.js';

interface BreadcrumbSegment {
  label: string;
  onClick?: () => void;
}

interface BreadcrumbsProps {
  /** Show only the current page, on one line, for a narrow screen. The back
   *  button still leads to the parent. */
  compact?: boolean;
}

export function Breadcrumbs({ compact = false }: BreadcrumbsProps) {
  const { current, navigate, goToParent, canGoToParent } = useNavigation();

  const segments: BreadcrumbSegment[] = [];

  switch (current.view) {
    case 'home':
      segments.push({ label: 'Home' });
      break;
    case 'initiatives':
      segments.push({ label: 'Initiatives & Projects' });
      break;

    case 'initiative':
      segments.push({
        label: 'Initiatives & Projects',
        onClick: () => navigate({ view: 'initiatives' }),
      });
      segments.push({ label: current.initiativeName ?? 'Initiative' });
      break;

    case 'projects':
      segments.push({ label: 'Projects' });
      break;

    case 'project':
      segments.push({
        label: 'Projects',
        onClick: () => navigate({ view: 'projects' }),
      });
      segments.push({ label: current.projectName ?? 'Project' });
      break;

    case 'my-tasks':
      segments.push({ label: 'My Tasks' });
      break;

    case 'worktrees':
      segments.push({ label: 'Worktrees' });
      break;

    case 'decisions':
      segments.push({ label: 'Decisions' });
      break;

    case 'decision':
      segments.push({ label: 'Decisions', onClick: () => navigate({ view: 'decisions' }) });
      segments.push({ label: current.displayId ?? 'Decision' });
      break;

    case 'task':
      if (current.fromView === 'my-tasks') {
        segments.push({
          label: 'My Tasks',
          onClick: () => navigate({ view: 'my-tasks' }),
        });
      } else {
        segments.push({
          label: 'Projects',
          onClick: () => navigate({ view: 'projects' }),
        });
      }
      if (current.projectId) {
        segments.push({
          label: current.projectName ?? 'Project',
          onClick: () =>
            navigate({ view: 'project', id: current.projectId, projectName: current.projectName }),
        });
      }
      segments.push({ label: current.taskName ?? current.displayId ?? 'Task' });
      break;

    case 'settings':
      segments.push({ label: 'Settings' });
      break;
  }

  const backButton = canGoToParent && (
    <button
      onClick={goToParent}
      aria-label="Go to parent"
      className={
        compact
          ? 'size-11 shrink-0 -ml-2 flex items-center justify-center text-fg-faint hover:text-fg transition-colors'
          : 'text-fg-faint hover:text-fg transition-colors py-0.5'
      }
    >
      <svg
        xmlns="http://www.w3.org/2000/svg"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth={2}
        strokeLinecap="round"
        strokeLinejoin="round"
        className="w-4 h-4"
      >
        <path d="m15 18-6-6 6-6" />
      </svg>
    </button>
  );

  if (compact) {
    return (
      <nav aria-label="Breadcrumb" className="flex items-center gap-1 min-w-0">
        {backButton}
        <span className="truncate text-body text-fg font-medium" aria-current="page">
          {segments.at(-1)?.label}
        </span>
      </nav>
    );
  }

  return (
    <nav aria-label="Breadcrumb" className="flex items-center gap-2 px-6 py-3">
      {backButton}
      <ol className="flex items-center gap-1 text-xs">
        {segments.map((segment, index) => {
          const isLast = index === segments.length - 1;
          return (
            <li key={index} className="flex items-center gap-1">
              {index > 0 && (
                <svg
                  xmlns="http://www.w3.org/2000/svg"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth={2}
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  className="w-3 h-3 text-fg-faint"
                  aria-hidden="true"
                >
                  <path d="m9 18 6-6-6-6" />
                </svg>
              )}
              {segment.onClick && !isLast ? (
                <button
                  onClick={segment.onClick}
                  className="text-fg-muted hover:text-fg transition-colors cursor-pointer py-0.5 px-1 -mx-1 rounded"
                >
                  {segment.label}
                </button>
              ) : (
                <span className="text-fg" aria-current="page">
                  {segment.label}
                </span>
              )}
            </li>
          );
        })}
      </ol>
    </nav>
  );
}
