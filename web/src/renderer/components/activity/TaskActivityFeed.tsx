import { useState, useCallback } from 'react';
import { useTaskActivity } from '../../hooks/useGraphQL.js';
import { useActivityEdges } from '../../hooks/useActivityEdges.js';
import { ActivityTimeline } from './ActivityTimeline.js';

interface TaskActivityFeedProps {
  taskId: string;
}

export function TaskActivityFeed({ taskId }: TaskActivityFeedProps) {
  const [afterCursor, setAfterCursor] = useState<string | null>(null);
  const { data, fetching, error } = useTaskActivity(taskId, 20, afterCursor);
  const activity = data?.task?.activity;

  const onAdvanceCursor = useCallback((cursor: string) => setAfterCursor(cursor), []);
  const { displayEdges, hasNextPage, handleLoadMore, reset } = useActivityEdges(
    activity,
    onAdvanceCursor,
  );

  if (error) {
    return (
      <div>
        <p className="text-error text-body-sm">
          Failed to load activity.{' '}
          <button
            onClick={() => {
              reset();
              setAfterCursor(null);
            }}
            className="underline hover:no-underline"
          >
            Retry
          </button>
        </p>
      </div>
    );
  }

  return (
    <ActivityTimeline
      showHeading={false}
      edges={displayEdges}
      hasNextPage={hasNextPage}
      loading={fetching}
      onLoadMore={handleLoadMore}
    />
  );
}
