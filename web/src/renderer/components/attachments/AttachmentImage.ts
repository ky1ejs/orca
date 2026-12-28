import { useEffect, useState } from 'react';
import { fetchAttachment } from '../../graphql/client.js';

type Preview = { id?: string; url?: string; blob?: Blob; failed?: boolean };

/** Originals require auth and the renderer's CSP allows their blob URLs. */
export function useAttachmentImage(id: string | undefined) {
  const [preview, setPreview] = useState<Preview>({});
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (!id) return;
    const controller = new AbortController();
    let url: string | undefined;
    fetchAttachment(id, controller.signal).then(
      (blob) => {
        if (controller.signal.aborted) return;
        url = URL.createObjectURL(blob);
        setPreview({ id, url, blob });
      },
      () => {
        if (!controller.signal.aborted) setPreview({ id, failed: true });
      },
    );
    return () => {
      controller.abort();
      if (url) URL.revokeObjectURL(url);
    };
  }, [id, attempt]);
  return {
    ...(preview.id === id ? preview : {}),
    retry: () => {
      setPreview({});
      setAttempt((current) => current + 1);
    },
  };
}

/** Gate the fetch itself. Native img loading alone can't defer an authenticated fetch. */
export function useNearViewport(node: Element | null) {
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    if (!node || visible) return;
    if (typeof IntersectionObserver === 'undefined') {
      setVisible(true);
      return;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          setVisible(true);
          observer.disconnect();
        }
      },
      { rootMargin: '120px' },
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, [node, visible]);
  return visible;
}
