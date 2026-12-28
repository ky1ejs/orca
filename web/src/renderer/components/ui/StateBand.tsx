import { Button } from './Button.js';

type Action = { label: string; onClick: () => void; disabled?: boolean };

interface StateBandProps {
  tone: 'waiting' | 'neutral';
  label: string;
  children: string;
  primaryAction?: Action;
  quietAction?: Action;
}

export function StateBand({ tone, label, children, primaryAction, quietAction }: StateBandProps) {
  const waiting = tone === 'waiting';
  return (
    <div
      className={`flex flex-wrap items-center justify-between gap-3 rounded-lg border p-4 ${waiting ? 'border-permission-edge bg-permission-muted' : 'border-edge-subtle bg-surface-band'}`}
    >
      <div className="min-w-0">
        <p className={`text-label-md ${waiting ? 'text-permission' : 'text-info'}`}>{label}</p>
        <p className="text-body text-fg">{children}</p>
      </div>
      {(primaryAction || quietAction) && (
        <div className="flex flex-wrap items-center gap-2">
          {primaryAction && (
            <Button size="lg" onClick={primaryAction.onClick} disabled={primaryAction.disabled}>
              {primaryAction.label}
            </Button>
          )}
          {quietAction && (
            <Button variant="quiet" onClick={quietAction.onClick} disabled={quietAction.disabled}>
              {quietAction.label}
            </Button>
          )}
        </div>
      )}
    </div>
  );
}
