import type { ComponentPropsWithRef, ReactNode } from 'react';

const variants = {
  primary: 'bg-accent text-on-accent enabled:hover:bg-accent-hover',
  secondary: 'border border-edge-control bg-surface-raised text-fg enabled:hover:bg-surface-hover',
  quiet: 'text-fg-secondary enabled:hover:bg-surface-hover',
  danger: 'text-error enabled:hover:bg-surface-hover',
};

const sizes = { sm: 'h-8', md: 'h-9', lg: 'h-10' };

type ButtonProps = ComponentPropsWithRef<'button'> & {
  variant?: keyof typeof variants;
  size?: keyof typeof sizes;
  icon?: ReactNode;
  busy?: boolean;
  busyLabel?: string;
};

export function Button({
  variant = 'primary',
  size = 'md',
  icon,
  busy = false,
  busyLabel = 'Saving…',
  disabled,
  type = 'button',
  className = '',
  children,
  ...props
}: ButtonProps) {
  return (
    <button
      {...props}
      type={type}
      disabled={disabled || busy}
      aria-busy={busy || undefined}
      className={`focus-ring inline-grid max-w-full place-items-center rounded-md px-3 text-label-md transition-colors duration-fast touch:min-h-11 disabled:opacity-50 ${variants[variant]} ${sizes[size]} ${className}`}
    >
      <span
        aria-hidden={busy}
        className={`col-start-1 row-start-1 inline-flex items-center gap-2 ${busy ? 'invisible' : ''}`}
      >
        {icon && (
          <span aria-hidden="true" className="shrink-0 [&>svg]:size-4">
            {icon}
          </span>
        )}
        {children}
      </span>
      <span className={`col-start-1 row-start-1 ${busy ? '' : 'invisible'}`} aria-hidden={!busy}>
        {busyLabel}
      </span>
    </button>
  );
}
