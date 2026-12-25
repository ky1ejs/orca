// @vitest-environment jsdom
import { afterEach, expect, it } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import '@testing-library/jest-dom/vitest';
import { AttachmentPicker, useAttachmentPicker } from './AttachmentPicker.js';

afterEach(cleanup);

function Picker() {
  const picker = useAttachmentPicker();
  return <AttachmentPicker picker={picker} disabled={false} />;
}

const file = (name: string, size = 3) => new File([new Uint8Array(size)], name);

it('offers every accepted type in the file dialog', () => {
  render(<Picker />);
  expect(screen.getByLabelText('Attach files')).toHaveAttribute(
    'accept',
    '.png,.jpg,.jpeg,.gif,.webp,.txt,.log,.md,.csv,.json,.pdf',
  );
});

it('takes images and other files, up to 5 and 3', async () => {
  render(<Picker />);
  const names = ['a.png', 'b.JPG', 'c.gif', 'd.webp', 'e.jpeg', 'f.txt', 'g.pdf', 'h.csv'];
  await userEvent.upload(
    screen.getByLabelText('Attach files'),
    names.map((n) => file(n)),
  );
  for (const name of names) {
    expect(screen.getByRole('button', { name: `Remove ${name}` })).toBeVisible();
  }
  await userEvent.upload(screen.getByLabelText('Attach files'), file('i.json'));
  expect(screen.getByRole('alert')).toHaveTextContent(
    'Choose up to 5 images and 3 other files at a time.',
  );
  expect(screen.queryByRole('button', { name: 'Remove i.json' })).not.toBeInTheDocument();
});

it.each([
  ['an SVG', file('logo.svg'), "logo.svg isn't a type Orca takes"],
  ['text over 2 MB', file('big.md', 2 * 1024 * 1024 + 1), 'big.md is over 2 MB'],
  ['an empty file', file('empty.log', 0), 'empty.log is empty.'],
])('refuses %s and says why', async (_name, refused, message) => {
  render(<Picker />);
  // A file dialog's filter can be switched off, and drag and drop has none.
  await userEvent.upload(screen.getByLabelText('Attach files'), refused, { applyAccept: false });
  expect(screen.getByRole('alert')).toHaveTextContent(message);
  expect(screen.queryByRole('button', { name: /^Remove/ })).not.toBeInTheDocument();
});

it('refuses a selection over 30 MB in all, though each file is within its limit', async () => {
  render(<Picker />);
  const tenMiB = 10 * 1024 * 1024;
  const pdfs = ['a.pdf', 'b.pdf', 'c.pdf'].map((n) => file(n, tenMiB));
  await userEvent.upload(screen.getByLabelText('Attach files'), pdfs);
  expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  expect(screen.getAllByRole('button', { name: /^Remove/ })).toHaveLength(3);
  await userEvent.upload(screen.getByLabelText('Attach files'), file('d.png', 1));
  expect(screen.getByRole('alert')).toHaveTextContent('Choose files totaling 30 MB or less.');
  expect(screen.queryByRole('button', { name: 'Remove d.png' })).not.toBeInTheDocument();
});
