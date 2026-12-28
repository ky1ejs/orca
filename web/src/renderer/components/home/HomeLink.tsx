import type { ReactNode } from 'react';
import { useNavigation } from '../../navigation/context.js';
import {
  defaultAddressMode,
  toPath,
  toUrl,
  type NavigationState,
} from '../../navigation/routes.js';
import { useWorkspace } from '../../workspace/context.js';

export function useHomeLink() {
  const { navigate } = useNavigation();
  const { currentWorkspace, switchWorkspace, workspaces } = useWorkspace();

  function open(entry: NavigationState, slug = currentWorkspace?.slug) {
    if (slug && slug !== currentWorkspace?.slug) switchWorkspace(slug);
    navigate(entry);
  }

  return { open, workspaces, currentSlug: currentWorkspace?.slug };
}

export function HomeLink({
  entry,
  slug,
  children,
  label,
  className = '',
}: {
  entry: NavigationState;
  slug?: string;
  children: ReactNode;
  label?: string;
  className?: string;
}) {
  const { open, currentSlug } = useHomeLink();
  const target = slug ?? currentSlug;
  return (
    <a
      href={target ? toUrl(defaultAddressMode(), toPath(target, entry)) : '/'}
      aria-label={label}
      className={`focus-ring rounded-sm hover:underline ${className}`}
      onClick={(event) => {
        if (event.button !== 0 || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey)
          return;
        event.preventDefault();
        open(entry, target);
      }}
    >
      {children}
    </a>
  );
}
