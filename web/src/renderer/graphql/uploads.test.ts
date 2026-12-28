import { afterEach, expect, it, vi } from 'vitest';
import { createBatchUploader, uploadFiles, createAttachmentUploader } from './uploads.js';

vi.mock('./client.js', () => ({
  GRAPHQL_URL: 'https://orca.test/graphql',
  getToken: async () => 'session',
}));
afterEach(() => vi.unstubAllGlobals());

it('sends metadata to Orca and only raw files to storage in selection order', async () => {
  const request = vi.fn(async (url: string, options: RequestInit) => {
    if (options.method === 'PUT') return new Response(null, { status: 200 });
    const { variables } = JSON.parse(String(options.body));
    expect(url).toBe('https://orca.test/graphql');
    expect(variables).toEqual({
      filename: expect.any(String),
      mimeType: 'image/png',
      byteSize: 3,
      targetId: 'project',
      targetType: 'PROJECT',
    });
    return Response.json({
      data: {
        prepareAttachmentUpload: {
          uploadUrl: 'https://bucket.test/' + variables.filename,
          uploadId: variables.filename,
          requiredHeaders: { contentType: 'image/png' },
        },
      },
    });
  });
  vi.stubGlobal('fetch', request);
  const files = ['1.png', '2.png'].map((name) => new File(['abc'], name, { type: 'image/png' }));
  expect(await uploadFiles('PROJECT', 'project', files)).toEqual(['1.png', '2.png']);
  for (const file of files)
    expect(request).toHaveBeenCalledWith('https://bucket.test/' + file.name, {
      method: 'PUT',
      body: file,
      credentials: 'omit',
      redirect: 'error',
      headers: { 'Content-Type': 'image/png' },
    });
});

it('names a file the type its name gives it and PUTs it with the type the server chose', async () => {
  const request = vi.fn(async (_url: string, options: RequestInit) => {
    if (options.method === 'PUT') return new Response(null, { status: 200 });
    // A browser gives a .log or .md file no type, or a guess, so the name decides.
    expect(JSON.parse(String(options.body)).variables.mimeType).toBe('text/markdown');
    return Response.json({
      data: {
        prepareAttachmentUpload: {
          uploadUrl: 'https://bucket.test/notes',
          uploadId: 'notes',
          requiredHeaders: { contentType: 'text/markdown' },
        },
      },
    });
  });
  vi.stubGlobal('fetch', request);
  const notes = new File(['# Notes'], 'notes.MD', { type: '' });
  expect(await uploadFiles('TASK_COMMENT', 'task', [notes])).toEqual(['notes']);
  expect(request).toHaveBeenCalledWith(
    'https://bucket.test/notes',
    expect.objectContaining({ headers: { 'Content-Type': 'text/markdown' } }),
  );
});

it('rejects a failed PUT before publishing IDs', async () => {
  vi.stubGlobal(
    'fetch',
    vi
      .fn()
      .mockResolvedValueOnce(
        Response.json({
          data: {
            prepareAttachmentUpload: {
              uploadUrl: 'https://bucket.test',
              uploadId: 'pending',
              requiredHeaders: { contentType: 'image/png' },
            },
          },
        }),
      )
      .mockResolvedValueOnce(new Response(null, { status: 403 })),
  );
  await expect(
    uploadFiles('TASK', 'task', [new File(['abc'], 'test.png', { type: 'image/png' })]),
  ).rejects.toThrow('The upload link expired.');
});

it('replays the project claim after losing a committed response', async () => {
  const committed = new Set<string>();
  let tickets = 0;
  const request = vi.fn(async (_url: string, options: RequestInit) => {
    if (options.method === 'PUT') return new Response(null, { status: 200 });
    const { query, variables } = JSON.parse(String(options.body));
    if (query.includes('prepareAttachmentUpload'))
      return Response.json({
        data: {
          prepareAttachmentUpload: {
            uploadId: String(++tickets),
            uploadUrl: 'https://bucket.test',
            requiredHeaders: { contentType: 'image/png' },
          },
        },
      });
    committed.add(variables.uploadId);
    if (request.mock.calls.length === 3) throw new Error('lost response');
    return Response.json({ data: { finalizeAttachmentUpload: { id: 'a' } } });
  });
  vi.stubGlobal('fetch', request);
  const upload = createAttachmentUploader();
  const file = new File(['abc'], 'design.png', { type: 'image/png' });
  await expect(upload('PROJECT', 'project', file)).rejects.toThrow('lost response');
  await upload('PROJECT', 'project', file);
  expect(tickets).toBe(1);
  expect(committed).toEqual(new Set(['1']));
  expect(request).toHaveBeenCalledTimes(4);
});

it.each(['TASK', 'PROJECT_COMMENT'])(
  'keeps the same %s batch on a lost submission response',
  async (type) => {
    let tickets = 0;
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_url: string, options: RequestInit) =>
        options.method === 'PUT'
          ? new Response(null, { status: 200 })
          : Response.json({
              data: {
                prepareAttachmentUpload: {
                  uploadId: String(++tickets),
                  uploadUrl: 'https://bucket.test',
                  requiredHeaders: { contentType: 'image/png' },
                },
              },
            }),
      ),
    );
    const files = ['a', 'b'].map((name) => new File(['abc'], name, { type: 'image/png' }));
    const upload = createBatchUploader();
    const submit = async (body: string) => upload(type, 'parent', [...files], body);
    const body = type === 'TASK' ? '' : 'comment';
    const ids = await submit(body);
    expect(await submit(body)).toEqual(ids);
    expect(tickets).toBe(2);
    if (body) expect(await submit('edited')).not.toEqual(ids);
    expect(await upload(type, 'parent', [files[0]], body)).not.toEqual(ids);
  },
);

it('does not offer to retry or PUT a file when access is denied at preparation', async () => {
  const request = vi.fn().mockResolvedValue(
    Response.json({
      errors: [{ message: 'Task not found', extensions: { code: 'NOT_FOUND' } }],
    }),
  );
  vi.stubGlobal('fetch', request);
  const upload = createAttachmentUploader();
  const file = new File(['log'], 'session.log');
  await expect(upload('TASK', 'private-task', file)).rejects.toMatchObject({
    message: 'Task not found',
    retryable: false,
  });
  expect(request).toHaveBeenCalledTimes(1);
});

const finalizationErrors = [
  ['Uploads not found or expired', 'The upload link expired.', true],
  ['"expired.png" is not a valid PNG file', '"expired.png" is not a valid PNG file', false],
] as const;

it.each(finalizationErrors)('handles %s', async (message, reason, retryable) => {
  const finalized: string[] = [];
  let prepared = 0;
  const request = vi.fn(async (_url: string, options: RequestInit) => {
    if (options.method === 'PUT') return new Response(null, { status: 200 });
    const { query, variables } = JSON.parse(String(options.body));
    if (query.includes('prepareAttachmentUpload')) {
      return Response.json({
        data: {
          prepareAttachmentUpload: {
            uploadId: String(++prepared),
            uploadUrl: 'https://bucket.test',
            requiredHeaders: { contentType: 'image/png' },
          },
        },
      });
    }
    finalized.push(variables.uploadId);
    if (finalized.length === 1) {
      return Response.json({
        errors: [{ message, extensions: { code: 'BAD_USER_INPUT' } }],
      });
    }
    return Response.json({ data: { finalizeAttachmentUpload: { id: 'saved-image' } } });
  });
  vi.stubGlobal('fetch', request);
  const upload = createAttachmentUploader();
  const file = new File(['invalid bytes'], 'expired.png');
  await expect(upload('TASK', 'task', file)).rejects.toMatchObject({
    message: reason,
    retryable,
  });
  if (retryable) {
    await expect(upload('TASK', 'task', file)).resolves.toBe('saved-image');
    expect(finalized).toEqual(['1', '2']);
  }
});
