import { useState } from 'react';
import type { ImageUploadInput } from '../graphql/__generated__/generated.js';

function readImage(file: File): Promise<ImageUploadInput> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(reader.error);
    reader.onload = () =>
      resolve({ mimeType: file.type, contentBase64: String(reader.result).split(',')[1] });
    reader.readAsDataURL(file);
  });
}

export function useImagePicker() {
  const [selected, setSelected] = useState<{ file: File; input: ImageUploadInput }[]>([]);
  const files = selected.map((item) => item.file);
  const images = selected.map((item) => item.input);
  const [reading, setReading] = useState(false);
  const [error, setError] = useState('');
  const select = async (added: File[]) => {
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
    setReading(true);
    try {
      const items = await Promise.all(
        added.map(async (file) => ({ file, input: await readImage(file) })),
      );
      setSelected([...selected, ...items]);
    } catch {
      setError('Could not read the selected images.');
    } finally {
      setReading(false);
    }
  };

  function remove(index: number) {
    setSelected(selected.filter((_, i) => i !== index));
    setError('');
  }
  function clear() {
    setSelected([]);
    setError('');
  }
  return { files, images, reading, error, select, remove, clear };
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
        {picker.reading ? 'Reading images…' : 'Attach images'}
        <input
          type="file"
          className="sr-only"
          multiple
          accept="image/png,image/jpeg"
          disabled={disabled || picker.reading}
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
          disabled={disabled || picker.reading}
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
