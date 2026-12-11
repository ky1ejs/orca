const ONBOARDING_DONE_KEY = 'orca.onboardingDone';

interface OnboardingState {
  loading: boolean;
  workspaceCount: number;
  projectCount: number;
  /** Finished or skipped the flow, or seen with a project, on this device. */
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

export function readOnboardingDone(): boolean {
  try {
    return localStorage.getItem(ONBOARDING_DONE_KEY) === 'true';
  } catch {
    return false;
  }
}

export function writeOnboardingDone(): void {
  try {
    localStorage.setItem(ONBOARDING_DONE_KEY, 'true');
  } catch {
    // Storage unavailable: the flag lasts for this session only.
  }
}
