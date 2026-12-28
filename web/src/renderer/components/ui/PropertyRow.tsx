import { Field, type FieldProps } from './Field.js';

export function PropertyRow(props: FieldProps) {
  return <Field {...props} inlineLabel />;
}
