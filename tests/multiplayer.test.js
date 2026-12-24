const test = require('node:test');
const assert = require('node:assert/strict');
const { once } = require('node:events');
const { io: connectClient } = require('socket.io-client');
const { createGameServer } = require('../server');

function acknowledgement(socket, event, payload) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`${event} timed out`)), 3000);
    const callback = (response) => {
      clearTimeout(timer);
      resolve(response);
    };
    if (payload === undefined) socket.emit(event, callback);
    else socket.emit(event, payload, callback);
  });
}

function waitForState(socket, predicate) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      socket.off('gameState', onState);
      reject(new Error('Timed out waiting for game state'));
    }, 3000);
    function onState(state) {
      if (!predicate(state)) return;
      clearTimeout(timer);
      socket.off('gameState', onState);
      resolve(state);
    }
    socket.on('gameState', onState);
  });
}

async function waitFor(predicate) {
  for (let i = 0; i < 40; i += 1) {
    if (predicate()) return;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  throw new Error('Timed out waiting for server condition');
}

test('socket rooms synchronize play, reject invalid turns, and restore disconnected players', async (t) => {
  const { server, io, manager } = createGameServer();
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const url = `http://127.0.0.1:${server.address().port}`;
  const clients = [];
  t.after(async () => {
    for (const client of clients) client.disconnect();
    await new Promise((resolve) => io.close(resolve));
    if (server.listening) await new Promise((resolve) => server.close(resolve));
  });

  async function client() {
    const socket = connectClient(url, { transports: ['websocket'], forceNew: true });
    clients.push(socket);
    if (!socket.connected) await once(socket, 'connect');
    return socket;
  }

  const host = await client();
  const guest = await client();
  const late = await client();
  const created = await acknowledgement(host, 'createRoom', { name: 'Host' });
  assert.equal(created.ok, true);
  const joined = await acknowledgement(guest, 'joinRoom', { name: 'Guest', code: created.roomCode });
  assert.equal(joined.ok, true);
  assert.equal(joined.roomCode, created.roomCode);
  assert.notEqual(joined.playerId, created.playerId);

  const playingState = waitForState(guest, (state) => state.status === 'playing');
  const started = await acknowledgement(host, 'startGame');
  assert.equal(started.ok, true);
  const synchronized = await playingState;
  assert.equal(Object.keys(synchronized.territories).length, 42);
  assert.equal(synchronized.you.playerId, joined.playerId);

  const lateJoin = await acknowledgement(late, 'joinRoom', { name: 'Late', code: created.roomCode });
  assert.equal(lateJoin.ok, false);
  assert.match(lateJoin.error, /already started/);

  const guestOwn = Object.keys(synchronized.territories).find((id) => synchronized.territories[id].ownerId === joined.playerId);
  const premature = await acknowledgement(guest, 'placeArmies', { territoryId: guestOwn, armies: 1 });
  assert.equal(premature.ok, false);
  assert.match(premature.error, /not your turn/);

  const hostOwn = Object.keys(started.state.territories).find((id) => started.state.territories[id].ownerId === created.playerId);
  const placed = await acknowledgement(host, 'placeArmies', { territoryId: hostOwn, armies: 1 });
  assert.equal(placed.ok, true);
  assert.equal((await acknowledgement(host, 'endTurn')).ok, true);
  assert.equal((await acknowledgement(host, 'endTurn')).ok, true);
  assert.equal((await acknowledgement(host, 'endTurn')).ok, true);
  const guestTurn = await acknowledgement(guest, 'placeArmies', { territoryId: guestOwn, armies: 1 });
  assert.equal(guestTurn.ok, true);

  const room = manager.getRoom(created.roomCode);
  const guestPlayer = room.players.find((player) => player.id === joined.playerId);
  const token = guestPlayer.reconnectToken;
  guest.disconnect();
  await waitFor(() => guestPlayer.connected === false);
  const reconnected = await client();
  const restored = await acknowledgement(reconnected, 'reconnectRoom', {
    roomCode: created.roomCode,
    playerId: joined.playerId,
    token
  });
  assert.equal(restored.ok, true);
  assert.equal(restored.playerId, joined.playerId);
  assert.equal(guestPlayer.connected, true);
});
