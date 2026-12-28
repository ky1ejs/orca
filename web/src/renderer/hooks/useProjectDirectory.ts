import { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { usePlatform } from '../platform/usePlatform.js';

interface UseProjectDirectoryResult {
  directory: string | undefined;
  loading: boolean;
  updateDirectory: (directory: string) => Promise<void>;
}

export function useProjectDirectory(projectId: string | undefined): UseProjectDirectoryResult {
  const platform = usePlatform();
  const lookup = useMemo(
    () => (platform.kind === 'electron' && projectId ? { projectId, platform } : null),
    [platform, projectId],
  );
  const activeLookupRef = useRef<typeof lookup>(null);
  const [resolved, setResolved] = useState<{
    lookup: NonNullable<typeof lookup>;
    directory: string | undefined;
  } | null>(null);

  useEffect(() => {
    if (!lookup) return;
    activeLookupRef.current = lookup;
    let cancelled = false;
    const finish = (directory: string | undefined) => {
      if (!cancelled) {
        setResolved((previous) => (previous?.lookup === lookup ? previous : { lookup, directory }));
      }
    };
    void lookup.platform.orca.projectDir.get(lookup.projectId).then(
      (result) => finish(result?.directory),
      () => finish(undefined),
    );
    return () => {
      cancelled = true;
      activeLookupRef.current = null;
    };
  }, [lookup]);

  const updateDirectory = useCallback(
    async (dir: string) => {
      if (!lookup) return;
      const result = await lookup.platform.orca.projectDir.set(lookup.projectId, dir);
      if (activeLookupRef.current === lookup) setResolved({ lookup, directory: result.directory });
    },
    [lookup],
  );

  return {
    directory: resolved?.lookup === lookup ? resolved.directory : undefined,
    loading: lookup !== null && resolved?.lookup !== lookup,
    updateDirectory,
  };
}
