// @vitest-environment jsdom
import { describe, expect, it, vi, afterEach } from 'vitest';
import { render, cleanup, fireEvent } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';

const mockUpdate = vi.fn();
let settings: {
  data?: {
    me: { id: string; email: string };
    notificationSettings: { notifyByEmail: boolean; emailAvailable: boolean };
  };
  fetching: boolean;
  error?: Error;
};

vi.mock('../../hooks/useGraphQL.js', () => ({
  useNotificationSettings: () => settings,
  useUpdateNotificationSettings: () => ({ updateNotificationSettings: mockUpdate }),
}));

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

const { NotificationSettings } = await import('./NotificationSettings.js');

function withSettings(notifyByEmail: boolean, emailAvailable = true) {
  settings = {
    data: {
      me: { id: 'u1', email: 'kyle@example.com' },
      notificationSettings: { notifyByEmail, emailAvailable },
    },
    fetching: false,
  };
}

describe('NotificationSettings', () => {
  it('shows the email switch with the current value', () => {
    withSettings(true);
    const { getByRole, getByText } = render(<NotificationSettings />);
    expect(getByRole('switch')).toHaveAttribute('aria-checked', 'true');
    expect(getByText(/kyle@example.com/)).toBeInTheDocument();
  });

  it('turns emails off', () => {
    withSettings(true);
    const { getByRole } = render(<NotificationSettings />);
    fireEvent.click(getByRole('switch'));
    expect(mockUpdate).toHaveBeenCalledWith(false);
  });

  it('says when the server cannot send email', () => {
    withSettings(true, false);
    const { getByText } = render(<NotificationSettings />);
    expect(getByText(/isn't set up to send email/)).toBeInTheDocument();
  });

  it('says nothing about the server when it can send email', () => {
    withSettings(false);
    const { queryByText } = render(<NotificationSettings />);
    expect(queryByText(/isn't set up to send email/)).not.toBeInTheDocument();
  });
});
