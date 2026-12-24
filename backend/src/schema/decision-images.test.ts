import { expect, it, vi } from 'vitest';
import { createLoaders } from '../loaders.js';
import { decisionResolvers } from './decision.js';

it('batches answer histories and keeps images with their decision and timestamp', async () => {
  const history = Array.from({ length: 20 }, (_, i) => ({
    decisionId: 'd',
    answeredAt: new Date(i),
  }));
  const other = { decisionId: 'other', answeredAt: new Date(0) };
  const first = { ...history[0], filename: 'a.png' };
  const second = { ...history[0], filename: 'b.png' };
  const third = { ...other, filename: 'c.png' };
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
  expect(result[0]).toEqual([first, second]);
  expect(result.slice(1, 20)).toEqual(Array(19).fill([]));
  expect(result[20]).toEqual([third]);
  findMany.mockResolvedValue([]);
  expect(await getImages(other)).toEqual([]);
  expect(findMany).toHaveBeenCalledTimes(2);
});
