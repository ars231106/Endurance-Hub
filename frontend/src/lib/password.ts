/* These mirror PASSWORD_RULES in backend/app/schemas/user_schemas.py. The
   check here is only feedback while typing - the server enforces the same
   rules, because anything checked only in the browser can be bypassed. */
export const PASSWORD_RULES: [label: string, test: (value: string) => boolean][] = [
  ["8+ characters", (v) => v.length >= 8],
  ["lowercase", (v) => /[a-z]/.test(v)],
  ["uppercase", (v) => /[A-Z]/.test(v)],
  ["number", (v) => /\d/.test(v)],
  ["special", (v) => /[^A-Za-z0-9]/.test(v)],
];

export const missingRules = (value: string) =>
  PASSWORD_RULES.filter(([, test]) => !test(value)).map(([label]) => label);

// crypto, not Math.random: that is predictable, and must never be used for
// anything security-related.
const randomBelow = (n: number) => crypto.getRandomValues(new Uint32Array(1))[0]! % n;

/* Satisfies every rule by construction: one character from each set, random
   fill, then a shuffle so the guaranteed ones aren't always in front.
   Look-alikes (l, I, O, 0, 1) are left out. */
export function generatePassword(length = 16): string {
  const sets = ["abcdefghijkmnopqrstuvwxyz", "ABCDEFGHJKLMNPQRSTUVWXYZ", "23456789", "!@#$%^&*-_=+?"];
  const all = sets.join("");
  const pick = (set: string) => set.charAt(randomBelow(set.length));
  const chars = sets.map(pick);
  while (chars.length < length) chars.push(pick(all));

  for (let i = chars.length - 1; i > 0; i--) {
    const j = randomBelow(i + 1);
    [chars[i], chars[j]] = [chars[j]!, chars[i]!];
  }
  return chars.join("");
}
