const crypto = require('node:crypto');
const {
  REGIONS,
  TERRITORIES,
  TERRITORY_BY_ID,
  REGION_BY_ID,
  ADJACENCY,
  PLAYER_COLORS
} = require('./public/map-data');

const MAX_PLAYERS = 6;
const ROOM_CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const PHASES = Object.freeze({
  REINFORCEMENT: 'reinforcement',
  ATTACK: 'attack',
  FORTIFY: 'fortify',
  FINISHED: 'finished'
});

class GameError extends Error {}

function cleanName(value) {
  const name = String(value || '').trim().replace(/\s+/g, ' ').slice(0, 24);
  if (!name) throw new GameError('Enter a player name.');
  return name;
}

function randomId(prefix) {
  return `${prefix}_${crypto.randomBytes(8).toString('hex')}`;
}

function randomCode() {
  let code = '';
  for (let i = 0; i < 5; i += 1) {
    code += ROOM_CODE_ALPHABET[crypto.randomInt(0, ROOM_CODE_ALPHABET.length)];
  }
  return code;
}

function shuffle(items) {
  const result = [...items];
  for (let i = result.length - 1; i > 0; i -= 1) {
    const j = crypto.randomInt(0, i + 1);
    [result[i], result[j]] = [result[j], result[i]];
  }
  return result;
}

function rollDie() {
  return crypto.randomInt(1, 7);
}

function countTerritories(room, playerId) {
  if (!room.game) return 0;
  return Object.values(room.game.territories).filter((territory) => territory.ownerId === playerId).length;
}

function countArmies(room, playerId) {
  if (!room.game) return 0;
  return Object.values(room.game.territories)
    .filter((territory) => territory.ownerId === playerId)
    .reduce((total, territory) => total + territory.armies, 0);
}

function activePlayers(room) {
  return room.players.filter((player) => !player.eliminated && !player.left);
}

function addLog(room, message) {
  room.log.push({ id: randomId('log'), message, at: Date.now() });
  if (room.log.length > 100) room.log = room.log.slice(-100);
}

function touch(room) {
  room.version += 1;
}

function calculateReinforcements(room, playerId) {
  const territoryCount = countTerritories(room, playerId);
  const territoryBase = Math.max(3, Math.floor(territoryCount / 3));
  const controlledRegions = REGIONS.filter((region) => {
    const regionTerritories = TERRITORIES.filter((territory) => territory.region === region.id);
    return regionTerritories.length > 0 && regionTerritories.every((territory) => {
      return room.game.territories[territory.id].ownerId === playerId;
    });
  });
  const regionBonus = controlledRegions.reduce((total, region) => total + region.bonus, 0);
  return {
    total: territoryBase + regionBonus,
    territoryBase,
    regionBonus,
    controlledRegions: controlledRegions.map((region) => region.id)
  };
}

class RoomManager {
  constructor() {
    this.rooms = new Map();
  }

  createRoom({ name, socketId = null } = {}) {
    let code;
    do {
      code = randomCode();
    } while (this.rooms.has(code));
    const player = this.makePlayer(cleanName(name), socketId, 0);
    const room = {
      code,
      hostId: player.id,
      status: 'lobby',
      players: [player],
      game: null,
      log: [],
      version: 0,
      createdAt: Date.now()
    };
    this.rooms.set(code, room);
    addLog(room, `${player.name} created the room.`);
    touch(room);
    return { room, player };
  }

  joinRoom({ code, name, socketId = null } = {}) {
    const room = this.rooms.get(String(code || '').trim().toUpperCase());
    if (!room) throw new GameError('Room not found. Check the room code.');
    if (room.status !== 'lobby') throw new GameError('This match has already started.');
    if (room.players.length >= MAX_PLAYERS) throw new GameError('This room is full (6 players maximum).');
    const player = this.makePlayer(cleanName(name), socketId, room.players.length);
    room.players.push(player);
    addLog(room, `${player.name} joined the room.`);
    touch(room);
    return { room, player };
  }

  makePlayer(name, socketId, colorIndex = 0) {
    return {
      id: randomId('player'),
      name,
      color: PLAYER_COLORS[colorIndex % PLAYER_COLORS.length],
      connected: Boolean(socketId),
      socketId,
      reconnectToken: crypto.randomBytes(24).toString('hex'),
      eliminated: false,
      left: false,
      joinedAt: Date.now()
    };
  }

  getRoom(code) {
    return this.rooms.get(String(code || '').trim().toUpperCase());
  }

  getPlayer(room, playerId) {
    const player = room.players.find((candidate) => candidate.id === playerId);
    if (!player) throw new GameError('Player not found in this room.');
    return player;
  }

  reconnect({ code, playerId, token, socketId }) {
    const room = this.getRoom(code);
    if (!room) throw new GameError('Room not found.');
    const player = this.getPlayer(room, playerId);
    if (player.left || player.reconnectToken !== token) throw new GameError('Reconnection credentials are invalid.');
    player.connected = true;
    player.socketId = socketId;
    if (room.hostId === player.id || !room.players.some((candidate) => candidate.id === room.hostId && candidate.connected)) {
      room.hostId = player.id;
    }
    addLog(room, `${player.name} reconnected.`);
    touch(room);
    return { room, player };
  }

  disconnect({ room, player, socketId }) {
    if (player.socketId !== socketId) return false;
    player.connected = false;
    player.socketId = null;
    if (room.hostId === player.id) {
      const nextHost = room.players.find((candidate) => candidate.connected && !candidate.left);
      if (nextHost) room.hostId = nextHost.id;
    }
    addLog(room, `${player.name} disconnected.`);
    if (room.status === 'playing' && room.game.currentPlayerId === player.id && !player.eliminated) {
      addLog(room, `${player.name}'s turn was skipped while disconnected.`);
      this.advanceTurn(room, player.id);
    }
    touch(room);
    return true;
  }

  leaveRoom({ room, player }) {
    if (room.status === 'lobby') {
      room.players = room.players.filter((candidate) => candidate.id !== player.id);
      if (room.hostId === player.id) {
        room.hostId = room.players[0] ? room.players[0].id : null;
      }
      addLog(room, `${player.name} left the room.`);
      if (room.players.length === 0) this.rooms.delete(room.code);
      touch(room);
      return { room, removed: true };
    }

    player.connected = false;
    player.left = true;
    player.socketId = null;
    addLog(room, `${player.name} left the match.`);
    if (room.status === 'playing' && !player.eliminated) {
      const receiver = activePlayers(room).find((candidate) => candidate.id !== player.id);
      this.eliminateAndTransfer(room, player, receiver);
      if (room.game.currentPlayerId === player.id) this.advanceTurn(room, player.id);
    }
    if (room.hostId === player.id) {
      const nextHost = room.players.find((candidate) => candidate.connected && !candidate.left);
      if (nextHost) room.hostId = nextHost.id;
    }
    this.checkVictory(room);
    touch(room);
    return { room, removed: false };
  }

  eliminateAndTransfer(room, player, receiver) {
    player.eliminated = true;
    if (receiver) {
      for (const territory of Object.values(room.game.territories)) {
        if (territory.ownerId === player.id) territory.ownerId = receiver.id;
      }
      addLog(room, `${player.name} forfeited; their territories passed to ${receiver.name}.`);
    } else {
      addLog(room, `${player.name} was eliminated.`);
    }
  }

  startGame(room, playerId) {
    if (room.hostId !== playerId) throw new GameError('Only the host can start the game.');
    if (room.status !== 'lobby') throw new GameError('The game has already started.');
    if (room.players.length < 2 || room.players.length > MAX_PLAYERS) {
      throw new GameError('At least 2 and at most 6 players are required.');
    }
    if (room.players.filter((player) => player.connected).length < 2) {
      throw new GameError('At least two connected players are required.');
    }
    this.setupGame(room);
    return room;
  }

  setupGame(room) {
    const players = room.players.filter((player) => !player.left);
    if (players.length < 2) throw new GameError('At least two players are required.');
    room.players.forEach((player) => {
      player.eliminated = false;
    });
    const territories = {};
    const deck = shuffle(TERRITORIES);
    deck.forEach((territory, index) => {
      const owner = players[index % players.length];
      territories[territory.id] = { ownerId: owner.id, armies: 3 };
    });
    room.game = {
      territories,
      currentPlayerId: (players.find((player) => player.connected) || players[0]).id,
      phase: PHASES.REINFORCEMENT,
      turnNumber: 1,
      pendingReinforcements: 0,
      winnerId: null
    };
    room.status = 'playing';
    room.log = [];
    addLog(room, 'The conquest has begun. Territories were distributed and each starts with 3 armies.');
    this.beginTurn(room);
    touch(room);
  }

  beginTurn(room) {
    const player = this.getPlayer(room, room.game.currentPlayerId);
    const reinforcement = calculateReinforcements(room, player.id);
    room.game.phase = PHASES.REINFORCEMENT;
    room.game.pendingReinforcements = reinforcement.total;
    const regionText = reinforcement.controlledRegions.length
      ? ` Region bonuses: ${reinforcement.controlledRegions.map((id) => REGION_BY_ID[id].name).join(', ')}.`
      : '';
    addLog(room, `${player.name} received ${reinforcement.total} armies (${reinforcement.territoryBase} territory armies).${regionText}`);
  }

  requirePlayingPlayer(room, playerId) {
    if (room.status !== 'playing' || !room.game) throw new GameError('The game is not active.');
    const player = this.getPlayer(room, playerId);
    if (player.connected === false && player.socketId === null && player.left) throw new GameError('You have left the game.');
    if (player.eliminated) throw new GameError('Eliminated players cannot perform actions.');
    if (room.game.currentPlayerId !== player.id) throw new GameError('It is not your turn.');
    return player;
  }

  placeArmies(room, playerId, { territoryId, armies } = {}) {
    const player = this.requirePlayingPlayer(room, playerId);
    if (room.game.phase !== PHASES.REINFORCEMENT) throw new GameError('Armies can only be placed during reinforcement.');
    const territory = room.game.territories[territoryId];
    if (!territory || territory.ownerId !== player.id) throw new GameError('Choose one of your territories.');
    const amount = Number(armies);
    if (!Number.isInteger(amount) || amount <= 0) throw new GameError('Army amount must be a positive whole number.');
    if (amount > room.game.pendingReinforcements) throw new GameError('Not enough reinforcements available.');
    territory.armies += amount;
    room.game.pendingReinforcements -= amount;
    addLog(room, `${player.name} placed ${amount} ${amount === 1 ? 'army' : 'armies'} on ${TERRITORY_BY_ID[territoryId].name}.`);
    touch(room);
    return { ok: true };
  }

  attack(room, playerId, { from, to } = {}) {
    const player = this.requirePlayingPlayer(room, playerId);
    if (room.game.phase !== PHASES.ATTACK) throw new GameError('Attacks are only allowed during the attack phase.');
    const source = room.game.territories[from];
    const target = room.game.territories[to];
    if (!source || !target || from === to) throw new GameError('Choose a valid source and target.');
    if (source.ownerId !== player.id) throw new GameError('Your attack must start from your territory.');
    if (target.ownerId === player.id) throw new GameError('You cannot attack your own territory.');
    if (!ADJACENCY[from].includes(to)) throw new GameError('Territories must be adjacent to attack.');
    if (source.armies < 2) throw new GameError('Leave at least one army behind to attack.');

    const attackerDice = Math.min(3, source.armies - 1);
    const defenderDice = Math.min(2, target.armies);
    const attackerRolls = Array.from({ length: attackerDice }, rollDie).sort((a, b) => b - a);
    const defenderRolls = Array.from({ length: defenderDice }, rollDie).sort((a, b) => b - a);
    let attackerLosses = 0;
    let defenderLosses = 0;
    const comparisons = Math.min(attackerRolls.length, defenderRolls.length);
    for (let i = 0; i < comparisons; i += 1) {
      if (attackerRolls[i] > defenderRolls[i]) defenderLosses += 1;
      else attackerLosses += 1;
    }
    source.armies -= attackerLosses;
    target.armies -= defenderLosses;
    const previousOwnerId = target.ownerId;
    const result = {
      from,
      to,
      attackerRolls,
      defenderRolls,
      attackerLosses,
      defenderLosses,
      conquered: target.armies <= 0,
      attackerId: player.id,
      defenderId: previousOwnerId
    };
    addLog(room,
      `${player.name} attacked ${TERRITORY_BY_ID[to].name} from ${TERRITORY_BY_ID[from].name}: ` +
      `dice [${attackerRolls.join(', ')}] vs [${defenderRolls.join(', ')}]; ` +
      `attacker lost ${attackerLosses}, defender lost ${defenderLosses}.`
    );

    if (target.armies <= 0) {
      const movingArmies = Math.min(attackerDice, source.armies - 1);
      if (movingArmies < 1) {
        target.armies = 1;
        result.conquered = false;
        addLog(room, `${TERRITORY_BY_ID[to].name} held because the attacker could not leave an army behind.`);
      } else {
        source.armies -= movingArmies;
        target.ownerId = player.id;
        target.armies = movingArmies;
        result.movingArmies = movingArmies;
        addLog(room, `${TERRITORY_BY_ID[to].name} was conquered by ${player.name}.`);
        if (countTerritories(room, previousOwnerId) === 0) {
          const previousOwner = this.getPlayer(room, previousOwnerId);
          previousOwner.eliminated = true;
          addLog(room, `${previousOwner.name} was eliminated.`);
        }
        this.checkVictory(room);
      }
    }
    touch(room);
    return result;
  }

  fortify(room, playerId, { from, to, armies } = {}) {
    const player = this.requirePlayingPlayer(room, playerId);
    if (room.game.phase !== PHASES.FORTIFY) throw new GameError('Fortification is only allowed after attacks.');
    const source = room.game.territories[from];
    const target = room.game.territories[to];
    if (!source || !target || from === to) throw new GameError('Choose a valid source and destination.');
    if (source.ownerId !== player.id || target.ownerId !== player.id) {
      throw new GameError('Fortification must move between your territories.');
    }
    if (!ADJACENCY[from].includes(to)) throw new GameError('Fortification requires adjacent territories.');
    const amount = Number(armies);
    if (!Number.isInteger(amount) || amount <= 0) throw new GameError('Army amount must be a positive whole number.');
    if (amount >= source.armies) throw new GameError('Leave at least one army in the source territory.');
    source.armies -= amount;
    target.armies += amount;
    addLog(room, `${player.name} moved ${amount} ${amount === 1 ? 'army' : 'armies'} from ${TERRITORY_BY_ID[from].name} to ${TERRITORY_BY_ID[to].name}.`);
    touch(room);
    return { ok: true };
  }

  endTurn(room, playerId) {
    const player = this.requirePlayingPlayer(room, playerId);
    if (room.game.phase === PHASES.REINFORCEMENT) {
      room.game.phase = PHASES.ATTACK;
      addLog(room, `${player.name} finished reinforcement.`);
    } else if (room.game.phase === PHASES.ATTACK) {
      room.game.phase = PHASES.FORTIFY;
      addLog(room, `${player.name} finished attacking.`);
    } else if (room.game.phase === PHASES.FORTIFY) {
      addLog(room, `${player.name} ended their turn.`);
      this.advanceTurn(room, player.id);
    } else {
      throw new GameError('The game is not active.');
    }
    touch(room);
    return { ok: true, phase: room.game.phase };
  }

  advanceTurn(room, fromPlayerId) {
    if (!room.game || room.status !== 'playing') return;
    const active = activePlayers(room);
    if (active.length <= 1) {
      this.checkVictory(room);
      return;
    }
    const fromIndex = room.players.findIndex((player) => player.id === fromPlayerId);
    const ordered = room.players.slice(fromIndex + 1).concat(room.players.slice(0, fromIndex + 1));
    const next = ordered.find((player) => active.includes(player) && player.connected && !player.left) ||
      ordered.find((player) => active.includes(player) && !player.left);
    if (!next) {
      this.checkVictory(room);
      return;
    }
    room.game.currentPlayerId = next.id;
    room.game.turnNumber += 1;
    this.beginTurn(room);
  }

  checkVictory(room) {
    if (!room.game || room.status !== 'playing') return;
    const active = activePlayers(room);
    if (active.length === 1) {
      room.game.winnerId = active[0].id;
      room.game.phase = PHASES.FINISHED;
      room.status = 'finished';
      addLog(room, `${active[0].name} wins the conquest!`);
    } else if (active.length === 0) {
      room.game.winnerId = null;
      room.game.phase = PHASES.FINISHED;
      room.status = 'finished';
      addLog(room, 'The conquest ended with no surviving players.');
    }
  }

  returnToLobby(room, playerId) {
    this.getPlayer(room, playerId);
    if (room.status !== 'finished') throw new GameError('The match is not finished.');
    room.players = room.players.filter((player) => !player.left);
    room.players.forEach((player) => {
      player.eliminated = false;
    });
    if (!room.players.some((player) => player.id === room.hostId)) {
      room.hostId = room.players[0] ? room.players[0].id : null;
    }
    room.game = null;
    room.status = 'lobby';
    room.log = [];
    addLog(room, 'Returned to the lobby. The host can start a new match.');
    touch(room);
    return room;
  }

  restartGame(room, playerId) {
    this.getPlayer(room, playerId);
    if (room.hostId !== playerId) throw new GameError('Only the host can start another match.');
    if (room.status !== 'finished') throw new GameError('The match is not finished.');
    room.players = room.players.filter((player) => !player.left);
    if (room.players.length < 2) throw new GameError('At least two players are required.');
    this.setupGame(room);
    return room;
  }

  stateFor(room, viewerId) {
    const game = room.game;
    const viewer = room.players.find((player) => player.id === viewerId);
    const players = room.players.map((player) => ({
      id: player.id,
      name: player.name,
      color: player.color,
      connected: player.connected,
      eliminated: player.eliminated,
      left: player.left,
      territoryCount: countTerritories(room, player.id),
      armyCount: countArmies(room, player.id)
    }));
    return {
      roomCode: room.code,
      status: room.status,
      hostId: room.hostId,
      version: room.version,
      players,
      currentPlayerId: game ? game.currentPlayerId : null,
      phase: game ? game.phase : null,
      turnNumber: game ? game.turnNumber : 0,
      territories: game ? Object.fromEntries(Object.entries(game.territories).map(([id, territory]) => [id, { ...territory }])) : {},
      pendingReinforcements: game && viewer && game.currentPlayerId === viewer.id ? game.pendingReinforcements : 0,
      winnerId: game ? game.winnerId : null,
      log: room.log.slice(-60),
      you: {
        playerId: viewerId,
        isHost: room.hostId === viewerId,
        isCurrent: Boolean(game && game.currentPlayerId === viewerId),
        canAct: Boolean(game && room.status === 'playing' && game.currentPlayerId === viewerId && viewer && !viewer.eliminated)
      }
    };
  }
}

module.exports = {
  GameError,
  PHASES,
  MAX_PLAYERS,
  RoomManager,
  calculateReinforcements,
  countTerritories,
  countArmies
};
