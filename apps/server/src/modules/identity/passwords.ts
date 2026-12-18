import { randomBytes } from 'node:crypto';
import { argon2id, argon2Verify } from 'hash-wasm';

/** Argon2id password hashing (OWASP-recommended parameters). */
export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  return argon2id({
    password,
    salt,
    parallelism: 1,
    iterations: 2,
    memorySize: 19456,
    hashLength: 32,
    outputType: 'encoded',
  });
}

export async function verifyPassword(password: string, encoded: string): Promise<boolean> {
  try {
    return await argon2Verify({ password, hash: encoded });
  } catch {
    return false;
  }
}

export function validatePasswordStrength(
  password: string,
  email: string,
  username: string,
): string | null {
  if (password.length < 10) return "Password must be at least 10 characters";
  if (password.length > 128) return "Password must be at most 128 characters";
  const lower = password.toLowerCase();
  if (email && lower.includes(email.toLowerCase())) return "Password must not contain your email";
  if (username && lower.includes(username.toLowerCase())) return "Password must not contain your username";
  return null;
}
