import { z } from 'zod';

export const loginSchema = z.object({
  email: z.email('Enter a valid email address').transform((s) => s.trim().toLowerCase()),
  password: z.string().min(1, 'Enter your password').max(200),
});
export type LoginInput = z.infer<typeof loginSchema>;

/** Passwords that pass the length rule but that nobody should use. */
const COMMON_PASSWORDS = new Set([
  'password',
  'password1',
  'password12',
  'password123',
  'password1234',
  'passw0rd',
  'qwerty123456',
  'qwertyuiop',
  '1234567890',
  '12345678910',
  'iloveyou123',
  'admin123456',
  'letmein123',
  'welcome123',
  'changeme123',
]);

/**
 * The password rules, enforced wherever a password is set: at least 10 characters with a
 * letter and a digit, and not a well-known password. Expressed once so the client can show
 * the same message before the request.
 */
export const PASSWORD_RULES = 'At least 10 characters, with a letter and a number.';

export const passwordSchema = z
  .string()
  .min(10, 'Use at least 10 characters')
  .max(200, 'Use at most 200 characters')
  .refine((s) => /[A-Za-z]/.test(s) && /\d/.test(s), 'Include at least one letter and one number')
  .refine(
    (s) => !COMMON_PASSWORDS.has(s.toLowerCase().replace(/[^a-z0-9]/gi, '')),
    'That password is too common',
  );
