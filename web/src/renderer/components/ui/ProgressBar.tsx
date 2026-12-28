export function ProgressBar({ value, max, label }: { value: number; max: number; label: string }) {
  return (
    <progress
      aria-label={label}
      className="block h-1 w-full overflow-hidden rounded-full bg-surface-active [&::-webkit-progress-bar]:bg-surface-active [&::-webkit-progress-value]:rounded-full [&::-webkit-progress-value]:bg-fg-secondary"
      max={Math.max(1, max)}
      value={value}
    />
  );
}
