import type { ReactNode } from 'react';
import { Field, type FieldProps } from './Field.js';

type PropertyRowProps = FieldProps | { label: string; children: ReactNode };

export function PropertyRow(props: PropertyRowProps) {
  if ('children' in props) {
    return (
      <div className="grid min-w-0 grid-cols-[84px_minmax(0,1fr)] items-center gap-x-3">
        <span className="break-words text-label-md text-fg-muted">{props.label}</span>
        <div className="min-w-0">{props.children}</div>
      </div>
    );
  }
  return <Field {...props} inlineLabel />;
}
