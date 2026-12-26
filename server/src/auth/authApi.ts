import { zValidator } from '@hono/zod-validator';
import { Hono } from 'hono';
import { z } from 'zod';
import type { Auth } from './auth.js';

// Routes for /api/auth, the only ones reachable without a session.
export function createAuthApi(auth: Auth) {
  return new Hono()
    .get('/status', (c) => {
      c.header('Cache-Control', 'no-store');
      return c.json(auth.status(c), 200);
    })
    .post(
      '/login',
      zValidator(
        'json',
        z.object({ password: z.string().max(1000) }),
        (result, c) => {
          if (!result.success) return c.json({ error: 'invalid request' }, 400);
        },
      ),
      (c) => {
        const result = auth.login(c, c.req.valid('json').password);
        if (result.ok) return c.json({ ok: true as const }, 200);
        if (result.status === 429)
          c.header('Retry-After', String(result.retryAfterS));
        return c.json({ error: result.error }, result.status);
      },
    )
    .post('/logout', (c) => {
      auth.logout(c);
      return c.json({ ok: true as const }, 200);
    });
}
