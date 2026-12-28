import { useState } from 'react';
import { ATTACHMENT_ACCEPT, checkAttachmentSelection } from '../attachments/attachment-types.js';

/**
 * Files chosen for one upload. A choice the server would refuse, by type,
 * size, count or total, is refused here and leaves the selection as it was.
 */
export function useAttachmentPicker() {
  const [files, setSelected] = useState<File[]>([]);
  const [error, setError] = useState('');
  const select = (added: File[]) => {
    const next = [...files, ...added];
    const problem = checkAttachmentSelection(next);
    setError(problem ?? '');
    if (!problem) setSelected(next);
  };

  function remove(index: number) {
    setSelected((current) => current.filter((_, i) => i !== index));
    setError('');
  }
  function clear() {
    setSelected([]);
    setError('');
  }
  return { files, error, select, remove, clear };
}

export function AttachmentPicker({
  picker,
  disabled,
}: {
  picker: ReturnType<typeof useAttachmentPicker>;
  disabled: boolean;
}) {
  return (
    <div className="my-2 text-body-sm text-fg-muted">
      <label className="inline-flex cursor-pointer rounded-md border border-edge-control px-2 py-1 hover:bg-surface-hover focus-within:ring-2">
        Attach files
        <input
          type="file"
          className="sr-only"
          multiple
          accept={ATTACHMENT_ACCEPT}
          disabled={disabled}
          onChange={(event) => {
            picker.select(Array.from(event.target.files ?? []));
            event.target.value = '';
          }}
        />
      </label>
      {picker.files.map((file, index) => (
        <button
          type="button"
          key={index}
          className="ml-2 break-all hover:text-fg"
          disabled={disabled}
          aria-label={`Remove ${file.name}`}
          onClick={() => picker.remove(index)}
        >
          {file.name} ×
        </button>
      ))}
      {picker.error && (
        <p role="alert" className="text-error">
          {picker.error}
        </p>
      )}
    </div>
  );
}
