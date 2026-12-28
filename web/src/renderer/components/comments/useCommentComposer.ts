import { useState } from 'react';
import { useAttachmentPicker } from '../AttachmentPicker.js';

const SUBMIT_ERROR = 'Could not upload comment files. Try again.';

/** Keeps the shared draft, attachment, pending and error behavior for comment composers. */
export function useCommentComposer(
  onAdd: (body: string, files?: File[]) => Promise<string | null>,
) {
  const picker = useAttachmentPicker();
  const [draft, setDraft] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const body = draft.trim();

  const submit = async () => {
    if (!body || busy) return;
    setBusy(true);
    setError(null);
    try {
      const message = picker.files.length ? await onAdd(body, picker.files) : await onAdd(body);
      setError(message);
      if (message === null) {
        setDraft('');
        picker.clear();
      }
    } catch {
      setError(SUBMIT_ERROR);
    } finally {
      setBusy(false);
    }
  };

  return { body, busy, draft, error, picker, setDraft, submit };
}
