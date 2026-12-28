import { ChevronDown } from 'lucide-react';
import { useId } from 'react';
import type { ComponentPropsWithoutRef } from 'react';
import { Menu } from './Menu.js';

export type FieldProps = {
  label: string;
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  disabled?: boolean;
  saving?: boolean;
  error?: string;
} & (
  | {
      type?: 'text' | 'number' | 'date';
      inputProps?: Pick<
        ComponentPropsWithoutRef<'input'>,
        'min' | 'max' | 'step' | 'name' | 'required' | 'autoComplete' | 'autoFocus'
      >;
    }
  | { type: 'select'; options: readonly { value: string; label: string; disabled?: boolean }[] }
);

export function Field({
  label,
  value,
  onChange,
  placeholder,
  disabled,
  saving,
  error,
  inlineLabel,
  ...props
}: FieldProps & { inlineLabel?: boolean }) {
  const id = useId();
  const statusId = `${id}-status`;
  const controlProps = {
    id,
    disabled: disabled || saving,
    'aria-busy': saving || undefined,
    'aria-invalid': error ? true : undefined,
    'aria-describedby': error || saving ? statusId : undefined,
  };
  const controlClass = `focus-ring h-10 w-full min-w-0 rounded-md border bg-surface-raised px-3 text-body transition-colors duration-fast placeholder:text-fg-muted enabled:hover:bg-surface-hover disabled:opacity-50 touch:min-h-11 ${error ? 'border-error' : 'border-edge-control'}`;

  return (
    <div
      className={inlineLabel ? 'grid min-w-0 grid-cols-[84px_minmax(0,1fr)] gap-x-3' : 'min-w-0'}
    >
      <label
        htmlFor={id}
        className={
          inlineLabel
            ? 'flex min-h-10 items-center break-words text-label-md text-fg-muted touch:min-h-11'
            : 'mb-1 block text-label-md text-fg-secondary'
        }
      >
        {label}
      </label>
      {props.type === 'select' ? (
        <Menu
          kind="listbox"
          label={label}
          value={value}
          items={props.options}
          disabled={controlProps.disabled}
          onSelect={onChange}
          className="w-full"
          trigger={(triggerProps) => (
            <button
              {...triggerProps}
              {...controlProps}
              aria-describedby={[`${id}-value`, controlProps['aria-describedby']]
                .filter(Boolean)
                .join(' ')}
              type="button"
              className={`${controlClass} flex items-center justify-between gap-2 text-left aria-expanded:bg-surface-inset ${value ? 'text-fg' : 'text-fg-muted'}`}
            >
              <span id={`${id}-value`} className="truncate">
                {props.options.find((option) => option.value === value)?.label ??
                  (value || placeholder || 'Select…')}
              </span>
              <ChevronDown aria-hidden="true" className="size-4 shrink-0 text-fg-secondary" />
            </button>
          )}
        />
      ) : (
        <input
          {...props.inputProps}
          {...controlProps}
          type={props.type ?? 'text'}
          value={value}
          placeholder={placeholder}
          onChange={(event) => onChange(event.currentTarget.value)}
          className={`${controlClass} ${value ? 'text-fg' : 'text-fg-muted'}`}
        />
      )}
      {(error || saving) && (
        <p
          id={statusId}
          className={`col-start-2 mt-1 text-label-sm ${error ? 'text-error' : 'text-fg-muted'}`}
          role="status"
        >
          {error || 'Saving…'}
        </p>
      )}
    </div>
  );
}
