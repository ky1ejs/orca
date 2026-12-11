// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import {
  readOnboardingDone,
  shouldShowOnboarding,
  writeOnboardingDone,
} from './should-show-onboarding.js';

const NEW_USER = {
  loading: false,
  workspaceCount: 1,
  projectCount: 0,
  done: false,
};

describe('shouldShowOnboarding', () => {
  it('shows for a new user with one empty workspace', () => {
    expect(shouldShowOnboarding(NEW_USER)).toBe(true);
  });

  it('hides for an empty workspace when the user has other workspaces', () => {
    expect(shouldShowOnboarding({ ...NEW_USER, workspaceCount: 2 })).toBe(false);
  });

  it('hides while workspaces or projects are loading', () => {
    expect(shouldShowOnboarding({ ...NEW_USER, loading: true })).toBe(false);
  });

  it('hides once the workspace has projects', () => {
    expect(shouldShowOnboarding({ ...NEW_USER, projectCount: 1 })).toBe(false);
  });

  it('hides after the user skips or finishes it', () => {
    expect(shouldShowOnboarding({ ...NEW_USER, done: true })).toBe(false);
  });
});

describe('onboarding done flag', () => {
  afterEach(() => localStorage.clear());

  it('is false until written', () => {
    expect(readOnboardingDone()).toBe(false);
  });

  it('survives a reload once written', () => {
    writeOnboardingDone();
    expect(readOnboardingDone()).toBe(true);
  });
});
