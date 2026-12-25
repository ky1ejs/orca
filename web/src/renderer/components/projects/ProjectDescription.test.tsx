// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import { AttachmentKind } from '../../graphql/__generated__/generated.js';
import { ProjectDescription } from './ProjectDescription.js';

const mockFetchAttachment = vi.fn();

vi.mock('../../graphql/client.js', () => ({
  fetchAttachment: (id: string) => mockFetchAttachment(id),
}));

afterEach(() => {
  cleanup();
  mockFetchAttachment.mockReset();
});

const LOG = {
  id: 'f1',
  filename: 'app.log',
  mimeType: 'text/plain',
  kind: AttachmentKind.Text,
  byteSize: 10,
  reference: 'https://orca.example/attachments/f1',
};

function renderDescription() {
  render(
    <ProjectDescription description={`See [the log](${LOG.reference})`} attachments={[LOG]} />,
  );
  return screen.getByRole('link', { name: 'the log' });
}

it('says so when a description link fails to download its file', async () => {
  mockFetchAttachment.mockRejectedValue(new Error('Attachment download failed (404)'));
  const link = renderDescription();
  fireEvent.click(link);
  expect(mockFetchAttachment).toHaveBeenCalledWith('f1');
  expect(await screen.findByRole('alert')).toHaveTextContent(
    "Couldn't download app.log. Try again, or use its Download button below.",
  );

  // Trying again clears the message while the download runs.
  mockFetchAttachment.mockReturnValue(new Promise(() => {}));
  fireEvent.click(link);
  expect(screen.queryByRole('alert')).not.toBeInTheDocument();
});

it('shows the failure outside a long, collapsed description', async () => {
  // jsdom has no layout: report a height that makes the description collapse.
  const height = vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(2000);
  try {
    mockFetchAttachment.mockRejectedValue(new Error('Attachment download failed (404)'));
    const link = renderDescription();
    const frame = screen.getByTestId('collapsible-content');
    expect(frame.dataset.collapsed).toBe('true');
    fireEvent.click(link);
    const alert = await screen.findByRole('alert');
    expect(frame).not.toContainElement(alert);
  } finally {
    height.mockRestore();
  }
});
