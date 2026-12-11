import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

const ONBOARDING_DONE_KEY_PREFIX = 'orca.onboardingDone.';

interface OnboardingState {
  loading: boolean;
  workspaceCount: number;
  projectCount: number;
  /** This user finished or skipped the flow, or was seen with a project, on this device. */
  done: boolean;
}

/**
 * The first-run flow is for someone new to Orca: one workspace with no projects.
 * A person in more than one workspace has used Orca before, so an empty
 * workspace of theirs gets the normal (empty) project list instead.
 */
export function shouldShowOnboarding(state: OnboardingState): boolean {
  return !state.loading && !state.done && state.workspaceCount <= 1 && state.projectCount === 0;
}

function readOnboardingDone(userId: string): boolean {
  try {
    return localStorage.getItem(ONBOARDING_DONE_KEY_PREFIX + userId) === 'true';
  } catch {
    return false;
  }
}

function writeOnboardingDone(userId: string): void {
  try {
    localStorage.setItem(ONBOARDING_DONE_KEY_PREFIX + userId, 'true');
  } catch {
    // Storage unavailable: the flag lasts for this session only.
  }
}

interface UseOnboardingInput {
  /** Undefined until the signed-in user has loaded. */
  userId: string | undefined;
  loading: boolean;
  workspaceCount: number;
  projectCount: number;
}

/**
 * Decides whether AppShell shows the first-run flow, and remembers per user that
 * it is done. Once the flow is on screen it stays until completed or skipped:
 * creating the first project inside the flow refetches workspace data, which
 * would otherwise close the flow before its create-task step.
 */
export function useOnboarding({
  userId,
  loading,
  workspaceCount,
  projectCount,
}: UseOnboardingInput) {
  const [doneThisSession, setDoneThisSession] = useState<string | null>(null);
  const done = useMemo(
    () => userId !== undefined && (doneThisSession === userId || readOnboardingDone(userId)),
    [userId, doneThisSession],
  );
  const flowOpen = useRef(false);

  const complete = useCallback(() => {
    if (userId === undefined) return;
    setDoneThisSession(userId);
    writeOnboardingDone(userId);
  }, [userId]);

  // Someone with projects has been through first-run, whichever workspace is open.
  useEffect(() => {
    if (projectCount > 0 && !done && !flowOpen.current) complete();
  }, [projectCount, done, complete]);

  if (done) {
    flowOpen.current = false;
  } else if (
    shouldShowOnboarding({
      loading: loading || userId === undefined,
      workspaceCount,
      projectCount,
      done,
    })
  ) {
    flowOpen.current = true;
  }

  return { showOnboarding: flowOpen.current, completeOnboarding: complete };
}
