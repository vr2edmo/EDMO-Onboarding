import bcrypt from 'bcryptjs';

const COST = 10;

export function hashPassword(plain: string): Promise<string> {
  return bcrypt.hash(plain, COST);
}

export function verifyPassword(plain: string, hash: string): Promise<boolean> {
  return bcrypt.compare(plain, hash);
}

/**
 * A real hash of a random password, compared against when the email is unknown so that a
 * login attempt takes the same time whether or not the account exists.
 */
export const DUMMY_HASH = bcrypt.hashSync('timing-equalizer', COST);
