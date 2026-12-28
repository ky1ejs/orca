import { useId } from 'react';

interface OptionCardProps {
  name: string;
  value: string;
  title: string;
  detail?: string;
  recommended?: boolean;
  recommendationReason?: string;
  checked: boolean;
  disabled?: boolean;
  onChange: (value: string) => void;
}

export function OptionCard({
  name,
  value,
  title,
  detail,
  recommended,
  recommendationReason,
  checked,
  disabled,
  onChange,
}: OptionCardProps) {
  const id = useId();
  const describedBy = [detail && `${id}-detail`, recommended && `${id}-recommendation`]
    .filter(Boolean)
    .join(' ');
  return (
    <label className="relative block">
      <input
        type="radio"
        name={name}
        value={value}
        checked={checked}
        disabled={disabled}
        onChange={() => onChange(value)}
        aria-labelledby={`${id}-title`}
        aria-describedby={describedBy || undefined}
        className="peer sr-only"
      />
      <span className="flex min-h-11 gap-3 rounded-lg border border-edge-control bg-surface-raised p-3 text-fg transition-colors duration-fast hover:bg-surface-hover peer-checked:border-fg peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-info peer-disabled:opacity-50">
        <span
          aria-hidden="true"
          className={`mt-0.5 size-4 shrink-0 rounded-full border ${checked ? 'border-[5px] border-fg' : 'border-edge-control'}`}
        />
        <span className="min-w-0 wrap-anywhere">
          <span id={`${id}-title`} className="block text-label-md">
            {title}
          </span>
          {detail && (
            <span id={`${id}-detail`} className="block text-body text-fg-secondary">
              {detail}
            </span>
          )}
          {recommended && (
            <span id={`${id}-recommendation`} className="mt-1 block text-body text-info">
              {recommendationReason ? `Recommended: ${recommendationReason}` : 'Recommended'}
            </span>
          )}
        </span>
      </span>
    </label>
  );
}
