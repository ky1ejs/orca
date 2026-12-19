import { describe, expect, it } from 'vitest';
import { connect } from './test-client.js';

describe('list_changes', () => {
  it('passes the cursor and filters, and returns data as JSON without empty ids', async () => {
    const { calls, call } = await connect({
      changes: {
        events: [
          {
            cursor: '42',
            event: 'COMMENT_ADDED',
            occurredAt: '2026-12-19T00:00:00.000Z',
            taskId: 't1',
            projectId: null,
            decisionId: null,
            data: '{"id":"c1","taskId":"t1"}',
          },
        ],
        cursor: '45',
        hasMore: false,
        missedEvents: false,
      },
    });
    const reply = JSON.parse(
      (
        await call('list_changes', {
          workspaceId: 'ws1',
          after: '41',
          taskIds: ['ORCA-42'],
          events: ['COMMENT_ADDED'],
          limit: 10,
        })
      ).text,
    );
    expect(calls[0].variables).toMatchObject({
      workspaceId: 'ws1',
      after: '41',
      taskIds: ['ORCA-42'],
      events: ['COMMENT_ADDED'],
      first: 10,
    });
    expect(reply).toEqual({
      events: [
        {
          cursor: '42',
          event: 'COMMENT_ADDED',
          occurredAt: '2026-12-19T00:00:00.000Z',
          taskId: 't1',
          data: { id: 'c1', taskId: 't1' },
        },
      ],
      cursor: '45',
      hasMore: false,
      missedEvents: false,
    });
  });
});
