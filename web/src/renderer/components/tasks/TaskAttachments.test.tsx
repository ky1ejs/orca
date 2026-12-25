// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, fireEvent, cleanup, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import { __resetPlatformCacheForTests } from '../../platform/usePlatform.js';
import { AttachmentKind } from '../../graphql/__generated__/generated.js';

const mockFetchAttachment = vi.fn();

vi.mock('../../graphql/client.js', () => ({
  fetchAttachment: (id: string, signal?: AbortSignal) => mockFetchAttachment(id, signal),
}));

const IMAGE = AttachmentKind.Image;
const ATTACHMENTS = [
  { id: 'a1', filename: 'screenshot-1.png', mimeType: 'image/png', kind: IMAGE, byteSize: 100 },
  { id: 'a2', filename: 'screenshot-2.png', mimeType: 'image/png', kind: IMAGE, byteSize: 200 },
];
const LOG = {
  id: 'a3',
  filename: 'attachment-3.txt',
  mimeType: 'text/plain',
  kind: AttachmentKind.Text,
  byteSize: 2048,
};
const PDF = {
  id: 'a4',
  filename: 'report.pdf',
  mimeType: 'application/pdf',
  kind: AttachmentKind.Pdf,
  byteSize: 3 * 1024 * 1024,
};

beforeEach(() => {
  let next = 0;
  URL.createObjectURL = vi.fn(() => `blob:test/${++next}`);
  URL.revokeObjectURL = vi.fn();
  mockFetchAttachment.mockResolvedValue(new Blob(['png'], { type: 'image/png' }));
});

afterEach(() => {
  cleanup();
  delete (window as { orca?: unknown }).orca;
  __resetPlatformCacheForTests();
});

async function importAndRender(attachments = ATTACHMENTS) {
  const { TaskAttachments } = await import('./TaskAttachments.js');
  const result = render(<TaskAttachments attachments={attachments} />);
  return {
    ...result,
    rerenderWith: (next: typeof ATTACHMENTS) =>
      result.rerender(<TaskAttachments attachments={next} />),
  };
}

async function openFirst() {
  await waitFor(() => screen.getByRole('img', { name: 'screenshot-1.png' }));
  fireEvent.click(screen.getByRole('button', { name: 'Open screenshot-1.png' }));
}

describe('TaskAttachments', () => {
  it('renders nothing for a task without attachments', async () => {
    const { container } = await importAndRender([]);
    expect(container).toBeEmptyDOMElement();
    expect(mockFetchAttachment).not.toHaveBeenCalled();
  });

  it('downloads each attachment and shows it from a blob URL', async () => {
    await importAndRender();
    expect(screen.getByText('Attachments')).toBeInTheDocument();
    await waitFor(() =>
      expect(screen.getByRole('img', { name: 'screenshot-1.png' })).toHaveAttribute(
        'src',
        expect.stringMatching(/^blob:/),
      ),
    );
    expect(mockFetchAttachment).toHaveBeenCalledWith('a1', expect.any(AbortSignal));
    expect(mockFetchAttachment).toHaveBeenCalledWith('a2', expect.any(AbortSignal));
  });

  it('retries a failed attachment when clicked', async () => {
    mockFetchAttachment.mockRejectedValueOnce(new Error('502'));
    await importAndRender([ATTACHMENTS[0]]);
    await waitFor(() => expect(screen.getByText(/Couldn't load/)).toBeInTheDocument());

    fireEvent.click(screen.getByRole('button', { name: 'Retry loading screenshot-1.png' }));

    await waitFor(() => screen.getByRole('img', { name: 'screenshot-1.png' }));
    expect(mockFetchAttachment).toHaveBeenCalledTimes(2);
  });

  it('opens an attachment in a named dialog and returns focus on Escape', async () => {
    await importAndRender([ATTACHMENTS[0]]);
    await openFirst();

    expect(screen.getByRole('dialog', { name: 'screenshot-1.png' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Close' })).toHaveFocus();

    fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
    expect(screen.queryByTestId('attachment-viewer')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Open screenshot-1.png' })).toHaveFocus();
  });

  it('keeps app shortcuts and Tab from reaching the page while open', async () => {
    const shortcut = vi.fn();
    document.addEventListener('keydown', shortcut, true);
    await importAndRender([ATTACHMENTS[0]]);
    await openFirst();

    fireEvent.keyDown(document.activeElement!, { key: 'k', metaKey: true });
    fireEvent.keyDown(document.activeElement!, { key: 'Tab' });

    expect(shortcut).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'Close' })).toHaveFocus();
    document.removeEventListener('keydown', shortcut, true);
  });

  it('closes the viewer when its attachment leaves the list', async () => {
    const { rerenderWith } = await importAndRender();
    await openFirst();
    expect(screen.getByTestId('attachment-viewer')).toBeInTheDocument();

    rerenderWith([ATTACHMENTS[1]]);

    await waitFor(() => expect(screen.queryByTestId('attachment-viewer')).not.toBeInTheDocument());
  });

  it('aborts downloads and frees the blob URLs when it unmounts', async () => {
    const { unmount } = await importAndRender([ATTACHMENTS[0]]);
    await waitFor(() => screen.getByRole('img', { name: 'screenshot-1.png' }));
    const signal = mockFetchAttachment.mock.calls[0][1] as AbortSignal;

    unmount();

    expect(signal.aborted).toBe(true);
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:test/1');
  });

  describe('a text file', () => {
    it('lists it as a file row and downloads nothing until asked', async () => {
      await importAndRender([ATTACHMENTS[0], LOG]);
      await waitFor(() => screen.getByRole('img', { name: 'screenshot-1.png' }));

      expect(screen.getByTestId('attachment-a3')).toHaveTextContent('attachment-3.txt');
      expect(screen.getByTestId('attachment-a3')).toHaveTextContent('2 KB');
      expect(screen.queryByRole('img', { name: 'attachment-3.txt' })).not.toBeInTheDocument();
      expect(screen.getByText('Attachments').parentElement).toHaveTextContent('2');
      expect(mockFetchAttachment).toHaveBeenCalledTimes(1);
      expect(mockFetchAttachment).toHaveBeenCalledWith('a1', expect.any(AbortSignal));
    });

    it('saves it through a download link rather than showing it', async () => {
      const blob = new Blob(['log'], { type: 'text/plain' });
      mockFetchAttachment.mockResolvedValue(blob);
      const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
      await importAndRender([LOG]);

      fireEvent.click(screen.getByRole('button', { name: 'Download attachment-3.txt' }));

      await waitFor(() => expect(click).toHaveBeenCalledTimes(1));
      const link = click.mock.contexts[0] as HTMLAnchorElement;
      expect(link.download).toBe('attachment-3.txt');
      expect(link.href).toMatch(/^blob:/);
      expect(URL.createObjectURL).toHaveBeenCalledWith(blob);
      click.mockRestore();
    });

    it('saves it through the main process in the desktop app, without a link', async () => {
      // The packaged app loads from file://, where a download link doesn't save.
      const save = vi.fn().mockResolvedValue(true);
      (window as { orca?: unknown }).orca = { files: { save } };
      __resetPlatformCacheForTests();
      mockFetchAttachment.mockResolvedValue(new Blob(['log ✓'], { type: 'text/plain' }));
      const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
      await importAndRender([LOG]);
      const button = screen.getByRole('button', { name: 'Download attachment-3.txt' });

      fireEvent.click(button);

      await waitFor(() => expect(save).toHaveBeenCalledTimes(1));
      const [name, data] = save.mock.calls[0] as [string, Uint8Array];
      expect(name).toBe('attachment-3.txt');
      expect(new TextDecoder().decode(data)).toBe('log ✓');
      expect(click).not.toHaveBeenCalled();
      expect(URL.createObjectURL).not.toHaveBeenCalled();
      await waitFor(() => expect(button).toHaveTextContent('Download'));
      click.mockRestore();
    });

    it('says when the desktop app could not save it', async () => {
      (window as { orca?: unknown }).orca = {
        files: { save: vi.fn().mockRejectedValue(new Error('EACCES')) },
      };
      __resetPlatformCacheForTests();
      await importAndRender([LOG]);
      fireEvent.click(screen.getByRole('button', { name: 'Download attachment-3.txt' }));
      await waitFor(() => expect(screen.getByText("Couldn't download.")).toBeInTheDocument());
    });

    it('says when the download failed and tries again', async () => {
      mockFetchAttachment.mockRejectedValueOnce(new Error('502'));
      const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
      await importAndRender([LOG]);
      const button = screen.getByRole('button', { name: 'Download attachment-3.txt' });

      fireEvent.click(button);
      await waitFor(() => expect(screen.getByText("Couldn't download.")).toBeInTheDocument());
      expect(button).toHaveTextContent('Try again');

      fireEvent.click(button);
      await waitFor(() => expect(click).toHaveBeenCalledTimes(1));
      click.mockRestore();
    });
  });
});

it('loads only the opened discussion image and releases it on close', async () => {
  const { ImageLinks } = await import('./TaskAttachments.js');
  render(
    <>
      {Array.from({ length: 200 }, (_, i) => (
        <ImageLinks
          key={i}
          attachments={[{ ...ATTACHMENTS[0], id: String(i), filename: `photo-${i}.png` }]}
        />
      ))}
    </>,
  );
  expect(mockFetchAttachment).not.toHaveBeenCalled();
  const button = screen.getByText('photo-100.png');
  fireEvent.click(button);
  await screen.findByRole('img', { name: 'photo-100.png' });
  expect(mockFetchAttachment).toHaveBeenCalledTimes(1);
  expect(mockFetchAttachment).toHaveBeenCalledWith('100', expect.any(AbortSignal));
  fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
  expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:test/1');
  expect(button).toHaveFocus();
});

it('bounds previews on tasks with repeated uploads', async () => {
  await importAndRender(
    Array.from({ length: 12 }, (_, i) => ({
      ...ATTACHMENTS[0],
      id: String(i),
      filename: `file-${i}.png`,
    })),
  );
  await screen.findByRole('img', { name: 'file-0.png' });
  expect(mockFetchAttachment).toHaveBeenCalledTimes(5);
  expect(screen.getByText('file-11.png')).toBeVisible();
});

it('keeps a text file out of the previews and image buttons when a task has many images', async () => {
  // The log comes first, so a plain slice would make it a preview.
  await importAndRender([
    LOG,
    ...Array.from({ length: 6 }, (_, i) => ({
      ...ATTACHMENTS[0],
      id: String(i),
      filename: `file-${i}.png`,
    })),
  ]);
  await screen.findByRole('img', { name: 'file-0.png' });
  expect(mockFetchAttachment).toHaveBeenCalledTimes(5);
  expect(mockFetchAttachment).not.toHaveBeenCalledWith('a3', expect.anything());
  expect(screen.getByRole('button', { name: /file-5\.png/ })).toBeVisible();
  expect(screen.queryByRole('button', { name: /^attachment-3\.txt/ })).not.toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Download attachment-3.txt' })).toBeVisible();
  expect(screen.getByText('Attachments').parentElement).toHaveTextContent('7');
});

it('lists a PDF as a file row that downloads it, never as a preview', async () => {
  const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
  mockFetchAttachment.mockResolvedValue(new Blob(['%PDF-'], { type: 'application/pdf' }));
  await importAndRender([PDF]);
  expect(screen.getByTestId('attachment-a4')).toHaveTextContent('report.pdf');
  expect(screen.getByTestId('attachment-a4')).toHaveTextContent('3.0 MB');
  expect(screen.queryByRole('img')).not.toBeInTheDocument();
  expect(mockFetchAttachment).not.toHaveBeenCalled();

  fireEvent.click(screen.getByRole('button', { name: 'Download report.pdf' }));
  await waitFor(() => expect(click).toHaveBeenCalledTimes(1));
  expect((click.mock.contexts[0] as HTMLAnchorElement).download).toBe('report.pdf');
  click.mockRestore();
});

it('decides what to preview by kind, not by the file name or type', async () => {
  // A row the server calls a file is never rendered, whatever it is named.
  const disguised = { ...ATTACHMENTS[0], id: 'x', kind: AttachmentKind.File };
  await importAndRender([disguised]);
  expect(screen.queryByRole('img')).not.toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Download screenshot-1.png' })).toBeVisible();
  expect(mockFetchAttachment).not.toHaveBeenCalled();
});

it('shows a message’s images as buttons and its other files as rows', async () => {
  const { MessageAttachments } = await import('./TaskAttachments.js');
  render(<MessageAttachments attachments={[LOG, ATTACHMENTS[0], PDF]} />);
  expect(screen.getByRole('button', { name: /screenshot-1\.png/ })).toBeVisible();
  expect(screen.getByRole('button', { name: 'Download attachment-3.txt' })).toBeVisible();
  expect(screen.getByRole('button', { name: 'Download report.pdf' })).toBeVisible();
  expect(screen.queryByRole('button', { name: /^attachment-3\.txt/ })).not.toBeInTheDocument();
  expect(mockFetchAttachment).not.toHaveBeenCalled();
});

it('lists only images as image buttons', async () => {
  const { ImageLinks } = await import('./TaskAttachments.js');
  render(<ImageLinks attachments={[LOG, ATTACHMENTS[0]]} />);
  expect(screen.getByRole('button', { name: /screenshot-1\.png/ })).toBeVisible();
  expect(screen.queryByText('attachment-3.txt')).not.toBeInTheDocument();
});
