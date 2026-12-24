import { useState } from 'react';
export function useImagePicker() {
  const [files, setSelected] = useState<File[]>([]);
  const [error, setError] = useState('');
  const select = (added: File[]) => {
    setError('');
    const next = [...files, ...added];
    if (next.length > 5 || next.reduce((sum, file) => sum + file.size, 0) > 30 * 1024 * 1024) {
      setError('Choose up to five images totaling 30 MB or less.');
      return;
    }
    if (
      added.some(
        (file) =>
          !['image/jpeg', 'image/png'].includes(file.type) ||
          file.size > 10 * 1024 * 1024 ||
          !file.size,
      )
    ) {
      setError('Choose PNG or JPEG images up to 10 MB each.');
      return;
    }
    setSelected(next);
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

export function ImagePicker({
  picker,
  disabled,
}: {
  picker: ReturnType<typeof useImagePicker>;
  disabled: boolean;
}) {
  return (
    <div className="my-2 text-body-sm text-fg-muted">
      <label className="inline-flex cursor-pointer rounded-md border border-edge-subtle px-2 py-1 hover:bg-surface-hover focus-within:ring-2">
        Attach images
        <input
          type="file"
          className="sr-only"
          multiple
          accept="image/png,image/jpeg"
          disabled={disabled}
          onChange={(event) => {
            void picker.select(Array.from(event.target.files ?? []));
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
