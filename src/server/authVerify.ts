import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { Request } from 'express';

export interface VerifiedCaller {
  userId: string;
  email: string;
  displayName: string;
  emailVerified: boolean;
  isAuthenticated: boolean;
  isAdmin: boolean;
}

const ADMIN_EMAIL = (process.env.ADMIN_EMAIL || 'fahmida564656@gmail.com').toLowerCase();

function loadFirebaseProjectId(): string {
  try {
    const cfgPath = path.resolve(process.cwd(), 'firebase-applet-config.json');
    if (fs.existsSync(cfgPath)) {
      const parsed = JSON.parse(fs.readFileSync(cfgPath, 'utf8')) as { projectId?: string };
      return parsed.projectId ?? '';
    }
  } catch {
    // ignore
  }
  return '';
}

const FIREBASE_PROJECT_ID = loadFirebaseProjectId();
const CERTS_URL =
  'https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com';

let cachedCerts: Record<string, string> = {};
let certsExpiresAt = 0;

async function getGooglePublicCerts(): Promise<Record<string, string>> {
  const now = Date.now();
  if (now < certsExpiresAt && Object.keys(cachedCerts).length > 0) {
    return cachedCerts;
  }
  const resp = await fetch(CERTS_URL);
  if (!resp.ok) {
    throw new Error(`Failed to fetch Firebase public keys (${resp.status})`);
  }
  const cacheControl = resp.headers.get('cache-control') || '';
  const maxAgeMatch = cacheControl.match(/max-age=(\d+)/);
  const maxAgeSec = maxAgeMatch ? Number(maxAgeMatch[1]) : 3600;
  cachedCerts = (await resp.json()) as Record<string, string>;
  certsExpiresAt = now + maxAgeSec * 1000;
  return cachedCerts;
}

function base64UrlToBuffer(input: string): Buffer {
  const normalized = input.replace(/-/g, '+').replace(/_/g, '/');
  const pad = normalized.length % 4 === 0 ? '' : '='.repeat(4 - (normalized.length % 4));
  return Buffer.from(normalized + pad, 'base64');
}

export async function verifyFirebaseIdToken(token: string): Promise<{
  uid: string;
  email: string;
  emailVerified: boolean;
  name: string;
}> {
  const parts = token.split('.');
  if (parts.length !== 3) {
    throw new Error('Malformed JWT');
  }
  const [headerB64, payloadB64, sigB64] = parts;
  const header = JSON.parse(base64UrlToBuffer(headerB64).toString('utf8')) as {
    alg?: string;
    kid?: string;
  };
  const payload = JSON.parse(base64UrlToBuffer(payloadB64).toString('utf8')) as {
    aud?: string;
    iss?: string;
    sub?: string;
    exp?: number;
    iat?: number;
    email?: string;
    email_verified?: boolean;
    name?: string;
  };

  if (header.alg !== 'RS256' || !header.kid) {
    throw new Error('Unsupported token algorithm');
  }
  const certs = await getGooglePublicCerts();
  const certPem = certs[header.kid];
  if (!certPem) {
    throw new Error('Unknown signing key');
  }

  const verifier = crypto.createVerify('RSA-SHA256');
  verifier.update(`${headerB64}.${payloadB64}`);
  const signature = base64UrlToBuffer(sigB64);
  if (!verifier.verify(certPem, signature)) {
    throw new Error('Invalid token signature');
  }

  const nowSec = Math.floor(Date.now() / 1000);
  if (!payload.exp || payload.exp < nowSec) {
    throw new Error('Token expired');
  }
  if (!payload.sub) {
    throw new Error('Missing subject');
  }
  if (FIREBASE_PROJECT_ID) {
    if (payload.aud !== FIREBASE_PROJECT_ID) {
      throw new Error('Token audience mismatch');
    }
    if (payload.iss !== `https://securetoken.google.com/${FIREBASE_PROJECT_ID}`) {
      throw new Error('Token issuer mismatch');
    }
  }

  return {
    uid: payload.sub,
    email: (payload.email || '').toLowerCase(),
    emailVerified: Boolean(payload.email_verified),
    name: payload.name || payload.email || 'NASIR AI User',
  };
}

export async function resolveCaller(req: Request): Promise<VerifiedCaller> {
  const authHeader = req.headers.authorization;
  if (authHeader && authHeader.startsWith('Bearer ')) {
    const token = authHeader.slice(7).trim();
    if (token) {
      try {
        const verified = await verifyFirebaseIdToken(token);
        const isAdmin = verified.emailVerified && verified.email === ADMIN_EMAIL;
        return {
          userId: verified.uid,
          email: verified.email,
          displayName: verified.name,
          emailVerified: verified.emailVerified,
          isAuthenticated: true,
          isAdmin,
        };
      } catch {
        // Fall through to unauthenticated guest if invalid token? No: reject forged Bearer tokens!
        throw new Error('Invalid or expired authentication token');
      }
    }
  }

  const rawSession = req.headers['x-nasir-session'];
  const sessionId =
    typeof rawSession === 'string' && /^[a-zA-Z0-9_-]{8,64}$/.test(rawSession)
      ? `guest_${rawSession}`
      : `guest_${crypto.createHash('sha256').update(req.ip || 'local').digest('hex').slice(0, 16)}`;

  return {
    userId: sessionId,
    email: '',
    displayName: 'Guest Session',
    emailVerified: false,
    isAuthenticated: false,
    isAdmin: false,
  };
}
