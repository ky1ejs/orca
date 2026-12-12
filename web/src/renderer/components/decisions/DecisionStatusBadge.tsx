import { DecisionAskerType, DecisionStatus } from '../../graphql/__generated__/generated.js';

const statusConfig: Record<DecisionStatus, { label: string; className: string }> = {
  [DecisionStatus.Open]: { label: 'Open', className: 'bg-warning-muted text-warning' },
  [DecisionStatus.Answered]: { label: 'Answered', className: 'bg-success-muted text-success' },
  [DecisionStatus.Cancelled]: { label: 'Cancelled', className: 'bg-surface-hover text-fg-muted' },
};

export function DecisionStatusBadge({ status }: { status: DecisionStatus }) {
  const config = statusConfig[status];
  return (
    <span
      className={`inline-flex items-center rounded-full px-2 py-0.5 text-label-sm font-medium ${config.className}`}
      data-testid="decision-status-badge"
    >
      {config.label}
    </span>
  );
}

const ASKER_KINDS: Record<DecisionAskerType, string | null> = {
  [DecisionAskerType.Person]: null,
  [DecisionAskerType.Agent]: 'agent',
  [DecisionAskerType.Bot]: 'bot',
};

/** Who asked: their name, and "agent" or "bot" when a person didn't. */
export function DecisionAsker({ asker }: { asker: { type: DecisionAskerType; name: string } }) {
  const kind = ASKER_KINDS[asker.type];
  return (
    <span className="inline-flex items-center gap-1.5">
      <span>{asker.name}</span>
      {kind && (
        <span className="text-label-xs text-fg-muted bg-surface-inset border border-edge-subtle rounded-sm px-1 leading-tight">
          {kind}
        </span>
      )}
    </span>
  );
}
