import { expect, it, vi } from 'vitest';
import { createLoaders } from '../loaders.js';
import { decisionResolvers } from './decision.js';
import { commentResolvers } from './comment.js';

it('batches answer histories and keeps images with their decision and timestamp', async () => {
  const history = Array.from({ length: 20 }, (_, i) => ({
    decisionId: 'd',
    answeredAt: new Date(i),
  }));
  const other = { decisionId: 'other', answeredAt: new Date(0) };
  const image = { mimeType: 'image/png' };
  const first = { ...history[0], ...image, filename: 'a.png' };
  const second = { ...history[0], ...image, filename: 'b.png' };
  const third = { ...other, ...image, filename: 'c.png' };
  const findMany = vi.fn().mockResolvedValue([first, second, third]);
  const loaders = createLoaders({ messageImage: { findMany } } as never);
  const context = { loaders } as never;
  const getImages = (answer: typeof other) =>
    decisionResolvers.DecisionAnswer.images(answer as never, {}, context);
  const result = await Promise.all([...history, other].map(getImages));
  expect(findMany).toHaveBeenCalledTimes(1);
  expect(findMany).toHaveBeenCalledWith({
    where: {
      OR: [
        { decisionId: 'd', answeredAt: { in: history.map((a) => a.answeredAt) } },
        { decisionId: 'other', answeredAt: { in: [other.answeredAt] } },
      ],
    },
    orderBy: { filename: 'asc' },
  });
  const kind = { kind: 'IMAGE' };
  expect(result[0]).toEqual([
    { ...first, ...kind },
    { ...second, ...kind },
  ]);
  expect(result.slice(1, 20)).toEqual(Array(19).fill([]));
  expect(result[20]).toEqual([{ ...third, ...kind }]);
  findMany.mockResolvedValue([]);
  expect(await getImages(other)).toEqual([]);
  expect(findMany).toHaveBeenCalledTimes(2);
});

// Older desktop apps read `images` and show each one as an image, so files
// that aren't images reach only clients that read `attachments`.
it('lists only images in images and every file, with its kind, in attachments', async () => {
  const answeredAt = new Date(5);
  const rows = [
    { decisionId: 'd', answeredAt, commentId: 'c', filename: 'a.png', mimeType: 'image/png' },
    { decisionId: 'd', answeredAt, commentId: 'c', filename: 'b.gif', mimeType: 'image/gif' },
    { decisionId: 'd', answeredAt, commentId: 'c', filename: 'log.txt', mimeType: 'text/plain' },
    { decisionId: 'd', answeredAt, commentId: 'c', filename: 'r.pdf', mimeType: 'application/pdf' },
  ];
  const findMany = vi.fn().mockResolvedValue(rows);
  const context = { loaders: createLoaders({ messageImage: { findMany } } as never) } as never;
  const decision = { id: 'd', answeredAt } as never;
  const answer = { decisionId: 'd', answeredAt } as never;
  const comment = { id: 'c' } as never;
  const names = (files: Array<{ filename: string; kind: string }>) =>
    files.map((f) => `${f.filename}:${f.kind}`);
  const images = ['a.png:IMAGE', 'b.gif:IMAGE'];
  const all = [...images, 'log.txt:TEXT', 'r.pdf:PDF'];

  expect(names(await decisionResolvers.Decision.images(decision, {}, context))).toEqual(images);
  expect(names(await decisionResolvers.Decision.attachments(decision, {}, context))).toEqual(all);
  expect(names(await decisionResolvers.DecisionAnswer.images(answer, {}, context))).toEqual(images);
  expect(names(await decisionResolvers.DecisionAnswer.attachments(answer, {}, context))).toEqual(
    all,
  );
  expect(names(await commentResolvers.Comment.images(comment, {}, context))).toEqual(images);
  expect(names(await commentResolvers.Comment.attachments(comment, {}, context))).toEqual(all);
  expect(
    await decisionResolvers.Decision.attachments(
      { id: 'd', answeredAt: null } as never,
      {},
      context,
    ),
  ).toEqual([]);
});
