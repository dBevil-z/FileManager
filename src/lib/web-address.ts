export function webAddress(value: string) {
  try {
    const u = new URL(value);
    if (/^https?:$/.test(u.protocol) && !u.username && !u.password) return u;
  } catch {}
}
