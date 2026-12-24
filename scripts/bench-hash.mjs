import { hashPassword, verifyPassword } from '../src/server/auth/password.ts';
const password = crypto.randomUUID();
const stored = await hashPassword(password);
for (const [name, run] of [
  ['hash', () => hashPassword(password)],
  ['verify', () => verifyPassword(stored, password)],
]) {
  const times = [];
  for (let i = 0; i < 20; i++) {
    const start = performance.now();
    if (!(await run())) throw new Error(name);
    times.push(performance.now() - start);
  }
  times.sort((a, b) => a - b);
  console.log(name, 'Node wall time (ms)', { p50: times[9], p95: times[18] });
}
