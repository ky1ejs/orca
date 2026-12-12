import { useEffect, useRef, useState } from 'react';
import { useOpenTaskByDisplayId } from '../../hooks/useOpenTask.js';
import { useWorkspace } from '../../workspace/context.js';

interface TaskIdLinkProps {
  displayId: string;
  className?: string;
}

export function TaskIdLink({ displayId, className }: TaskIdLinkProps) {
  const openTask = useOpenTaskByDisplayId();
  const { currentWorkspace } = useWorkspace();
  const [resolving, setResolving] = useState(false);
  const [notFound, setNotFound] = useState(false);
  const notFoundTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (notFoundTimerRef.current) clearTimeout(notFoundTimerRef.current);
    };
  }, []);

  const handleClick = async (e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();

    if (!currentWorkspace) return;

    setResolving(true);
    setNotFound(false);

    const opened = await openTask(displayId.toUpperCase(), currentWorkspace.id);
    setResolving(false);
    if (!opened) {
      setNotFound(true);
      notFoundTimerRef.current = setTimeout(() => setNotFound(false), 2000);
    }
  };

  return (
    <button
      type="button"
      onClick={handleClick}
      className={`${
        className ??
        'text-accent hover:text-accent-hover hover:underline font-medium transition-colors'
      } ${resolving ? 'cursor-wait' : ''} ${notFound ? 'text-error' : ''}`.trim()}
      title={notFound ? `Task ${displayId} not found` : `Go to ${displayId}`}
    >
      {displayId}
    </button>
  );
}
