import { hash, verify } from '@node-rs/argon2';

// OWASP-recommended argon2id parameters (19 MiB, 2 iterations).
const OPTIONS = { memoryCost: 19456, timeCost: 2, parallelism: 1 } as const;

export function hashPassword(password: string): Promise<string> {
  return hash(password, OPTIONS);
}

export async function verifyPassword(hashed: string, password: string): Promise<boolean> {
  if (!hashed) return false;
  try {
    return await verify(hashed, password);
  } catch {
    return false;
  }
}

/** A hash to verify against when the account doesn't exist, so timing doesn't reveal it. */
let dummy: Promise<string> | null = null;
export function dummyHash(): Promise<string> {
  dummy ??= hashPassword('omni-dummy-password-for-timing');
  return dummy;
}

const COMMON = new Set([
  'password', 'password1', 'password123', '1234567890', '12345678910', 'qwertyuiop', 'iloveyou12',
  'letmein123', 'welcome123', 'omnipassword', 'passw0rd123', 'abcdefghij', 'qwerty1234', '0123456789',
]);

/** Returns a reason when the password is too weak, otherwise null. */
export function passwordProblem(password: string, context: string[] = []): string | null {
  if (password.length < 10) return 'Use at least 10 characters.';
  if (password.length > 200) return 'That password is too long.';
  const lower = password.toLowerCase();
  if (COMMON.has(lower)) return 'That password is too common.';
  if (/^(.)\1+$/.test(password)) return 'Avoid repeating a single character.';
  for (const c of context) {
    if (c && c.length >= 3 && lower.includes(c.toLowerCase())) return 'Don’t include your username or email in your password.';
  }
  return null;
}
