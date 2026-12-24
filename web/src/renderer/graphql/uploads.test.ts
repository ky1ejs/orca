import { afterEach, expect, it, vi } from 'vitest';
import { uploadImages } from './uploads.js';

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
  expect(await uploadImages('PROJECT', 'project', files)).toEqual(['1.png', '2.png']);
  for (const file of files)
    expect(request).toHaveBeenCalledWith('https://bucket.test/' + file.name, {
      method: 'PUT',
      body: file,
      credentials: 'omit',
      redirect: 'error',
      headers: { 'Content-Type': 'image/png' },
    });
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
    uploadImages('TASK', 'task', [new File(['abc'], 'test.png', { type: 'image/png' })]),
  ).rejects.toThrow('Upload failed');
});
