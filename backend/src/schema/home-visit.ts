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
