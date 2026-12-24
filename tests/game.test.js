const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const {
  RoomManager,
  calculateReinforcements,
  countTerritories
} = require('../game');
const {
  TERRITORIES,
  REGIONS,
  LINKS,
  ADJACENCY,
  TERRITORY_BY_ID
} = require('../public/map-data');

function setup(playerCount = 2) {
  const manager = new RoomManager();
  const { room, player: host } = manager.createRoom({ name: 'Host', socketId: 'host-socket' });
  const players = [host];
  for (let i = 1; i < playerCount; i += 1) {
    const { player } = manager.joinRoom({ code: room.code, name: `Player ${i + 1}`, socketId: `socket-${i}` });
    players.push(player);
  }
  manager.startGame(room, host.id);
  return { manager, room, host, players, guest: players[1] };
}

function firstTerritory(room, playerId) {
  return Object.keys(room.game.territories).find((id) => room.game.territories[id].ownerId === playerId);
}

test('map has 42 unique territories, six regions, and symmetric valid borders', () => {
  assert.equal(TERRITORIES.length, 42);
  assert.equal(new Set(TERRITORIES.map((territory) => territory.name)).size, 42);
  assert.equal(REGIONS.length, 6);
  for (const region of REGIONS) {
    assert.equal(TERRITORIES.filter((territory) => territory.region === region.id).length, 7);
  }
  for (const [a, b] of LINKS) {
    assert.ok(TERRITORY_BY_ID[a]);
    assert.ok(TERRITORY_BY_ID[b]);
    assert.ok(ADJACENCY[a].includes(b));
    assert.ok(ADJACENCY[b].includes(a));
  }
  for (const territory of TERRITORIES) assert.ok(ADJACENCY[territory.id].length > 0);
});

test('six-player rooms deal all territories, use distinct colors, and reject overflow', () => {
  const manager = new RoomManager();
  const { room, player: host } = manager.createRoom({ name: 'Host', socketId: 'host' });
  const players = [host];
  for (let i = 1; i < 6; i += 1) {
    const { player } = manager.joinRoom({ code: room.code, name: `P${i}`, socketId: `s${i}` });
    players.push(player);
  }
  assert.match(room.code, /^[A-Z2-9]{5}$/);
  assert.equal(new Set(players.map((player) => player.color)).size, 6);
  assert.throws(() => manager.joinRoom({ code: room.code, name: 'Overflow', socketId: 'overflow' }), /full/);
  manager.startGame(room, host.id);
  assert.equal(room.status, 'playing');
  for (const player of players) assert.equal(countTerritories(room, player.id), 7);
  assert.throws(() => manager.joinRoom({ code: room.code, name: 'Late', socketId: 'late' }), /already started/);
  assert.throws(() => manager.startGame(room, players[1].id), /host/);
  assert.equal(JSON.stringify(manager.stateFor(room, host.id)).includes('reconnectToken'), false);
});

test('reinforcements include region bonuses and placement is validated', () => {
  const { manager, room, host, guest } = setup();
  const ownId = firstTerritory(room, host.id);
  const own = room.game.territories[ownId];
  const pending = room.game.pendingReinforcements;
  const before = own.armies;
  manager.placeArmies(room, host.id, { territoryId: ownId, armies: 2 });
  assert.equal(own.armies, before + 2);
  assert.equal(room.game.pendingReinforcements, pending - 2);
  assert.throws(() => manager.placeArmies(room, host.id, { territoryId: ownId, armies: pending }), /Not enough/);
  assert.throws(() => manager.placeArmies(room, guest.id, { territoryId: firstTerritory(room, guest.id), armies: 1 }), /not your turn/);
  manager.endTurn(room, host.id);
  assert.equal(room.game.phase, 'attack');
  assert.throws(() => manager.placeArmies(room, host.id, { territoryId: ownId, armies: 1 }), /reinforcement/);

  for (const territory of Object.values(room.game.territories)) territory.ownerId = host.id;
  const reinforcement = calculateReinforcements(room, host.id);
  assert.equal(reinforcement.territoryBase, 14);
  assert.equal(reinforcement.regionBonus, 22);
  assert.equal(reinforcement.total, 36);
});

test('attacks reject invalid targets and preserve a legal army on conquest', () => {
  const { manager, room, host, guest } = setup();
  const sourceId = 'nor_1';
  const targetId = 'nor_2';
  for (const [id, territory] of Object.entries(room.game.territories)) {
    territory.ownerId = id === targetId || id === 'ver_7' || id === 'khe_1' ? guest.id : host.id;
    territory.armies = 3;
  }
  room.game.currentPlayerId = host.id;
  room.game.phase = 'attack';
  room.game.territories[sourceId].armies = 5;
  room.game.territories[targetId].armies = 1;
  assert.throws(() => manager.attack(room, host.id, { from: sourceId, to: 'khe_1' }), /adjacent/);
  assert.throws(() => manager.attack(room, host.id, { from: sourceId, to: sourceId }), /valid source/);
  room.game.territories[sourceId].armies = 1;
  assert.throws(() => manager.attack(room, host.id, { from: sourceId, to: targetId }), /at least one army/);
  room.game.territories[sourceId].armies = 5;

  const originalRandomInt = crypto.randomInt;
  let dieCall = 0;
  crypto.randomInt = (min, max) => {
    if (min === 1 && max === 7) {
      dieCall += 1;
      return dieCall <= 3 ? 6 : 1;
    }
    return originalRandomInt(min, max);
  };
  try {
    const result = manager.attack(room, host.id, { from: sourceId, to: targetId });
    assert.equal(result.conquered, true);
    assert.equal(result.movingArmies >= 1, true);
    assert.equal(room.game.territories[targetId].ownerId, host.id);
    assert.equal(room.game.territories[targetId].armies, result.movingArmies);
    assert.ok(room.game.territories[sourceId].armies >= 1);
    assert.equal(guest.eliminated, false);
  } finally {
    crypto.randomInt = originalRandomInt;
  }
});

test('fortification moves only between adjacent friendly territories and leaves one behind', () => {
  const { manager, room, host, guest } = setup();
  const sourceId = 'nor_1';
  const targetId = 'nor_2';
  room.game.currentPlayerId = host.id;
  room.game.phase = 'fortify';
  room.game.territories[sourceId].ownerId = host.id;
  room.game.territories[targetId].ownerId = host.id;
  room.game.territories[sourceId].armies = 5;
  room.game.territories[targetId].armies = 2;
  manager.fortify(room, host.id, { from: sourceId, to: targetId, armies: 2 });
  assert.equal(room.game.territories[sourceId].armies, 3);
  assert.equal(room.game.territories[targetId].armies, 4);
  assert.throws(() => manager.fortify(room, host.id, { from: sourceId, to: targetId, armies: 3 }), /at least one/);
  assert.throws(() => manager.fortify(room, host.id, { from: sourceId, to: 'khe_1', armies: 1 }), /adjacent|your territories/);
  assert.throws(() => manager.fortify(room, guest.id, { from: sourceId, to: targetId, armies: 1 }), /not your turn/);
});

test('turn phases advance in order and other players cannot act', () => {
  const { manager, room, host, guest } = setup();
  assert.equal(room.game.currentPlayerId, host.id);
  manager.endTurn(room, host.id);
  assert.equal(room.game.phase, 'attack');
  manager.endTurn(room, host.id);
  assert.equal(room.game.phase, 'fortify');
  manager.endTurn(room, host.id);
  assert.equal(room.game.currentPlayerId, guest.id);
  assert.equal(room.game.phase, 'reinforcement');
  assert.throws(() => manager.endTurn(room, host.id), /not your turn/);
});

test('disconnects skip a live turn and reconnect tokens restore the same player', () => {
  const { manager, room, host, guest } = setup();
  const guestSocket = guest.socketId;
  const token = guest.reconnectToken;
  manager.disconnect({ room, player: guest, socketId: guestSocket });
  assert.equal(guest.connected, false);
  assert.throws(() => manager.reconnect({ code: room.code, playerId: guest.id, token: 'wrong', socketId: 'new' }), /invalid/);
  manager.reconnect({ code: room.code, playerId: guest.id, token, socketId: 'reconnected-guest' });
  assert.equal(guest.connected, true);
  assert.equal(guest.socketId, 'reconnected-guest');
  manager.disconnect({ room, player: host, socketId: host.socketId });
  assert.equal(host.connected, false);
  assert.equal(room.game.currentPlayerId, guest.id);
});

test('last surviving player wins and can return to lobby or restart', () => {
  const { manager, room, host, guest } = setup();
  const sourceId = 'nor_1';
  const targetId = 'nor_2';
  for (const [id, territory] of Object.entries(room.game.territories)) {
    territory.ownerId = id === targetId ? guest.id : host.id;
    territory.armies = 3;
  }
  room.game.currentPlayerId = host.id;
  room.game.phase = 'attack';
  room.game.territories[sourceId].armies = 5;
  room.game.territories[targetId].armies = 1;
  const originalRandomInt = crypto.randomInt;
  let dieCall = 0;
  crypto.randomInt = (min, max) => {
    if (min === 1 && max === 7) {
      dieCall += 1;
      return dieCall <= 3 ? 6 : 1;
    }
    return originalRandomInt(min, max);
  };
  try {
    manager.attack(room, host.id, { from: sourceId, to: targetId });
  } finally {
    crypto.randomInt = originalRandomInt;
  }
  assert.equal(guest.eliminated, true);
  assert.equal(room.status, 'finished');
  assert.equal(room.game.winnerId, host.id);
  assert.throws(() => manager.placeArmies(room, guest.id, { territoryId: targetId, armies: 1 }), /not active|Eliminated/);
  manager.returnToLobby(room, host.id);
  assert.equal(room.status, 'lobby');
  assert.equal(room.game, null);
  manager.startGame(room, host.id);
  assert.equal(room.status, 'playing');
  assert.equal(guest.eliminated, false);
});
