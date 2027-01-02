/** stop/retry/wake outcome for the route layer */
export type ChatRequestResult =
  { ok: true } | { ok: false; status: 404 | 409 | 503; error: string };

export const notFound = (blockId: string): ChatRequestResult => ({
  ok: false,
  status: 404,
  error: `chat '${blockId}' not found — the block is missing or not a chat`,
});

export const conflict = (error: string): ChatRequestResult => ({
  ok: false,
  status: 409,
  error,
});

export const notConfigured: ChatRequestResult = {
  ok: false,
  status: 503,
  error: 'chat is not configured',
};
