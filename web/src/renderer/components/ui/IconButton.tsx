import type { ComponentPropsWithRef, ReactNode } from 'react';

type IconButtonProps = Omit<
  ComponentPropsWithRef<'button'>,
  'aria-label' | 'children' | 'title'
> & {
  label: string;
  icon: ReactNode;
};

export function IconButton({
  label,
  icon,
  type = 'button',
  className = '',
  ...props
}: IconButtonProps) {
  return (
    <button
      {...props}
      type={type}
      aria-label={label}
      title={label}
      className={`focus-ring inline-grid size-8 shrink-0 place-items-center rounded-md text-fg-secondary transition-colors duration-fast touch:size-11 enabled:hover:bg-surface-hover disabled:opacity-50 ${className}`}
    >
      <span aria-hidden="true" className="[&>svg]:size-4">
        {icon}
      </span>
    </button>
  );
}
