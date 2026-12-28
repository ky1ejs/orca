import { useState } from 'react';
import { useUndoDecision } from '../../hooks/useGraphQL.js';
import { graphQLErrorMessage } from '../../utils/graphql-error.js';
import { Button } from '../ui/Button.js';

export type DecisionAnswerReceipt = {
  id: string;
  displayId: string;
  title: string;
  answeredAt: string;
};

export function AnswerReceipt({
  receipt,
  reopened,
  onUndoError,
}: {
  receipt: DecisionAnswerReceipt;
  reopened: () => void;
  onUndoError?: () => void;
}) {
  const { undoDecision, fetching } = useUndoDecision();
  const [acknowledged, setAcknowledged] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function undo(allowAcknowledged = false) {
    setError(null);
    try {
      const result = await undoDecision(receipt.id, {
        answeredAt: receipt.answeredAt,
        allowAcknowledged,
      });
      if (
        result.error?.graphQLErrors.some(
          (entry) => entry.extensions?.code === 'ANSWER_ACKNOWLEDGED',
        )
      ) {
        setAcknowledged(true);
      } else if (result.error) {
        setError(graphQLErrorMessage(result.error));
        onUndoError?.();
      } else if (result.data?.reopenDecision) {
        reopened();
      }
    } catch {
      setError('Couldn’t undo the answer. Try again.');
      onUndoError?.();
    }
  }

  return (
    <li className="rounded-lg border border-edge bg-surface-band p-3 wrap-anywhere">
      <p role="status" className="text-body text-fg-secondary">
        Answer recorded for {receipt.title}.
        {acknowledged && ' The asker has already acknowledged this answer.'}
      </p>
      {acknowledged ? (
        <>
          <Button variant="secondary" busy={fetching} onClick={() => void undo(true)}>
            Reopen anyway
          </Button>
          <Button variant="quiet" disabled={fetching} onClick={() => setAcknowledged(false)}>
            Keep answer
          </Button>
        </>
      ) : (
        <Button variant="quiet" busy={fetching} onClick={() => void undo()}>
          Undo
        </Button>
      )}
      {error && (
        <p role="alert" className="text-body text-error">
          {error}
        </p>
      )}
    </li>
  );
}
