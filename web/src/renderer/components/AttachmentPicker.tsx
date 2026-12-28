import { useState } from 'react';
import { ATTACHMENT_ACCEPT, checkAttachmentSelection } from '../attachments/attachment-types.js';

/**
 * Files for one comment or answer. Keep the accepted files and report
 * rejected files individually, whether they were picked or dropped.
 */
export function useAttachmentPicker() {
  const [selection, setSelection] = useState<{ files: File[]; errors: string[] }>({
    files: [],
    errors: [],
  });

  function select(added: File[]) {
    setSelection(({ files }) => {
      const next = [...files];
      const errors: string[] = [];
      for (const file of added) {
        const problem = checkAttachmentSelection([...next, file]);
        if (problem)
          errors.push(problem.startsWith(file.name) ? problem : `${file.name}: ${problem}`);
        else next.push(file);
      }
      return { files: next, errors };
    });
  }

  function remove(index: number) {
    setSelection(({ files, errors }) => ({ files: files.filter((_, i) => i !== index), errors }));
  }
  function clear() {
    setSelection({ files: [], errors: [] });
  }
  return { ...selection, select, remove, clear };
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
      <label className="inline-flex cursor-pointer items-center rounded-md touch:min-h-11 border border-edge-control px-2 py-1 hover:bg-surface-hover focus-within:ring-2">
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
          className="ml-2 break-all hover:text-fg touch:min-h-11"
          disabled={disabled}
          aria-label={`Remove ${file.name}`}
          onClick={() => picker.remove(index)}
        >
          {file.name} ×
        </button>
      ))}
      {picker.errors.map((error, index) => (
        <p key={index} role="alert" className="text-error">
          {error}
        </p>
      ))}
    </div>
  );
}
