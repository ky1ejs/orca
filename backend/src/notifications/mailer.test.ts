import { afterEach, describe, expect, it, vi } from 'vitest';
import { createResendMailer, mailerFromEnv } from './mailer.js';

describe('mailerFromEnv', () => {
  it('is off unless both the key and the sender are set', () => {
    expect(mailerFromEnv({})).toBeNull();
    expect(mailerFromEnv({ RESEND_API_KEY: 'key' })).toBeNull();
    expect(mailerFromEnv({ EMAIL_FROM: 'Orca <orca@example.com>' })).toBeNull();
    expect(
      mailerFromEnv({ RESEND_API_KEY: ' ', EMAIL_FROM: 'Orca <orca@example.com>' }),
    ).toBeNull();
    expect(
      mailerFromEnv({ RESEND_API_KEY: 'key', EMAIL_FROM: 'Orca <orca@example.com>' }),
    ).not.toBeNull();
  });
});

describe('createResendMailer', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('posts the email to Resend', async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response('{}', { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);

    await createResendMailer('key', 'Orca <orca@example.com>').send({
      to: 'kyle@example.com',
      subject: 'Hi',
      text: 'Body',
      idempotencyKey: 'orca-notification-abc',
    });

    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('https://api.resend.com/emails');
    expect(init.headers).toMatchObject({
      Authorization: 'Bearer key',
      'Idempotency-Key': 'orca-notification-abc',
    });
    expect(JSON.parse(init.body as string)).toEqual({
      from: 'Orca <orca@example.com>',
      to: ['kyle@example.com'],
      subject: 'Hi',
      text: 'Body',
    });
  });

  it('throws with the status when Resend refuses', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(new Response('domain not verified', { status: 403 })),
    );

    await expect(
      createResendMailer('key', 'Orca <orca@example.com>').send({
        to: 'a@b.c',
        subject: 's',
        text: 't',
      }),
    ).rejects.toThrow('Resend refused the email: 403 domain not verified');
  });
});
