import { SignJWT, jwtVerify } from 'jose';
import { getSecret } from '../auth/jwt.js';
import { invalidInput } from './errors.js';

const audience = 'orca:home-visit';

export function signHomeVisit(userId: string, asOf: Date, snapshot: string): Promise<string> {
  return new SignJWT({ asOf: asOf.toISOString(), snapshot })
    .setProtectedHeader({ alg: 'HS256' })
    .setAudience(audience)
    .setSubject(userId)
    .setExpirationTime('1d')
    .sign(getSecret());
}

export async function verifyHomeVisit(token: string, userId: string) {
  const secret = getSecret();
  const error = invalidInput('Invalid Home visit token');
  const { payload } = await jwtVerify(token, secret, {
    algorithms: ['HS256'],
    audience,
    subject: userId,
    requiredClaims: ['asOf', 'snapshot', 'exp'],
  }).catch(() => {
    throw error;
  });
  if (typeof payload.asOf !== 'string' || typeof payload.snapshot !== 'string') throw error;
  return { asOf: new Date(payload.asOf), snapshot: payload.snapshot };
}

const completionAudience = 'orca:home-completion-page';

export type HomeCompletionCursor = {
  workspaceId: string | null;
  workspaceIds: string[];
  asOf: string;
  before: string | null;
  snapshot: string;
  last: { completedAt: string; kind: string; id: string };
};

export function signHomeCompletionCursor(userId: string, cursor: HomeCompletionCursor) {
  return new SignJWT(cursor)
    .setProtectedHeader({ alg: 'HS256' })
    .setAudience(completionAudience)
    .setSubject(userId)
    .setExpirationTime('1d')
    .sign(getSecret());
}

export async function verifyHomeCompletionCursor(token: string, userId: string) {
  const { payload } = await jwtVerify<HomeCompletionCursor>(token, getSecret(), {
    algorithms: ['HS256'],
    audience: completionAudience,
    subject: userId,
    requiredClaims: ['exp'],
  }).catch(() => {
    throw invalidInput('Invalid Home completion cursor');
  });
  return payload;
}
