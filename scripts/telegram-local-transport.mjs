// Preloaded only in the isolated Next process. No Telegram API call may leave this test.
const local = new URL(process.env.NEXT_PUBLIC_SUPABASE_URL);
if (
  !['localhost', '127.0.0.1'].includes(local.hostname) ||
  process.env.FAMILY_AUTH_E2E_BUILD !== '1' ||
  process.env.TELEGRAM_BOT_TOKEN !== 'local-ui-fixture' ||
  !process.send
)
  throw Error('Local invitation transport requires a local test server');

const originalFetch = globalThis.fetch;
globalThis.fetch = async (input, init) => {
  const url = new URL(input instanceof Request ? input.url : input);
  if (url.hostname !== 'api.telegram.org') return originalFetch(input, init);
  if (url.pathname !== '/botlocal-ui-fixture/sendMessage')
    throw Error('Unexpected Telegram method');
  const request = new Request(input, init);
  process.send({ testTelegramMessage: await request.json() });
  return Response.json({ ok: true });
};
