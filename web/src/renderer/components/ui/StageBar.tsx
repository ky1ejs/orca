interface StageBarProps {
  stages: readonly [string, string, string];
  current: 0 | 1 | 2;
  waiting?: boolean;
}

export function StageBar({ stages, current, waiting }: StageBarProps) {
  return (
    <div
      role="img"
      aria-label={`Stage: ${stages[current]}${waiting ? ' (waiting on you)' : ''}`}
      className="grid grid-cols-3 gap-1"
    >
      {stages.map((stage, index) => (
        <div aria-hidden="true" key={index} className="min-w-0">
          <div
            className={`mb-1 h-[3px] ${index < current ? 'bg-fg-secondary' : index > current ? 'bg-edge' : waiting ? 'bg-permission' : 'bg-info'}`}
          />
          <span
            className={`block break-words text-label-sm ${index === current ? 'font-semibold text-fg' : 'text-fg-muted'}`}
          >
            {stage}
            {index === current && waiting && (
              <span className="block font-normal text-fg-secondary">Waiting on you</span>
            )}
          </span>
        </div>
      ))}
    </div>
  );
}
