const test = require('node:test');
const assert = require('node:assert/strict');
const { once } = require('node:events');
const { createGameServer } = require('../server');

test('HTTP server exposes health and client assets but not server source', async (t) => {
  const { server, io } = createGameServer();
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(async () => {
    server.closeAllConnections();
    await new Promise((resolve) => io.close(resolve));
    if (server.listening) await new Promise((resolve) => server.close(resolve));
  });
  const base = `http://127.0.0.1:${server.address().port}`;

  const health = await fetch(`${base}/health`);
  assert.equal(health.status, 200);
  assert.deepEqual(await health.json(), { ok: true });

  const index = await fetch(`${base}/`);
  assert.equal(index.status, 200);
  assert.match(await index.text(), /id="worldMap"/);

  const map = await fetch(`${base}/map-data.js`);
  assert.equal(map.status, 200);
  assert.match(await map.text(), /Pelagos Crown/);

  const socketClient = await fetch(`${base}/socket.io/socket.io.js`);
  assert.equal(socketClient.status, 200);

  const missing = await fetch(`${base}/game.js`);
  assert.equal(missing.status, 404);
});
