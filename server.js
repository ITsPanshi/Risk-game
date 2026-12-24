const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { Server } = require('socket.io');
const { RoomManager, GameError } = require('./game');

const PUBLIC_DIR = path.join(__dirname, 'public');
const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon'
};

function createGameServer() {
  const manager = new RoomManager();
  const server = http.createServer((request, response) => {
    let requestUrl;
    try {
      requestUrl = new URL(request.url, 'http://localhost');
    } catch {
      response.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' });
      response.end('Bad request');
      return;
    }
    if (requestUrl.pathname === '/health') {
      response.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
      response.end(JSON.stringify({ ok: true }));
      return;
    }
    let relativePath;
    try {
      relativePath = requestUrl.pathname === '/' ? 'index.html' : decodeURIComponent(requestUrl.pathname.slice(1));
    } catch {
      response.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' });
      response.end('Bad request');
      return;
    }
    const filePath = path.resolve(PUBLIC_DIR, relativePath);
    if (!filePath.startsWith(`${PUBLIC_DIR}${path.sep}`) || !fs.existsSync(filePath) || !fs.statSync(filePath).isFile()) {
      response.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      response.end('Not found');
      return;
    }
    response.writeHead(200, {
      'Content-Type': MIME_TYPES[path.extname(filePath)] || 'application/octet-stream',
      'Cache-Control': 'no-cache'
    });
    fs.createReadStream(filePath).pipe(response);
  });
  const io = new Server(server);

  function sendState(room) {
    if (!room || !manager.rooms.has(room.code)) return;
    for (const player of room.players) {
      if (player.connected && player.socketId) {
        io.to(player.socketId).emit('gameState', manager.stateFor(room, player.id));
      }
    }
  }

  function reply(callback, payload) {
    if (typeof callback === 'function') callback(payload);
  }

  function fail(socket, callback, error) {
    const message = error instanceof GameError ? error.message : 'Something went wrong. Please try again.';
    if (!(error instanceof GameError)) console.error(error);
    reply(callback, { ok: false, error: message });
    if (typeof callback !== 'function') socket.emit('actionError', { message });
  }

  function context(socket) {
    const room = manager.getRoom(socket.data.roomCode);
    if (!room) throw new GameError('Join a room first.');
    const player = manager.getPlayer(room, socket.data.playerId);
    if (!player.connected || player.socketId !== socket.id) throw new GameError('Your connection is no longer active.');
    return { room, player };
  }

  function bind(socket, room, player) {
    socket.data.roomCode = room.code;
    socket.data.playerId = player.id;
    socket.join(room.code);
  }

  function perform(socket, callback, action) {
    try {
      const { room, player } = context(socket);
      const result = action(room, player) || {};
      reply(callback, { ok: true, ...result, state: manager.stateFor(room, player.id) });
      sendState(room);
      return { room, player, result };
    } catch (error) {
      fail(socket, callback, error);
      return null;
    }
  }

  io.on('connection', (socket) => {
    socket.data = {};

    socket.on('createRoom', (payload = {}, callback) => {
      if (socket.data.roomCode) {
        fail(socket, callback, new GameError('Leave your current room before creating another.'));
        return;
      }
      try {
        const { room, player } = manager.createRoom({ name: payload.name, socketId: socket.id });
        bind(socket, room, player);
        reply(callback, {
          ok: true,
          roomCode: room.code,
          playerId: player.id,
          reconnectToken: player.reconnectToken,
          state: manager.stateFor(room, player.id)
        });
        sendState(room);
      } catch (error) {
        fail(socket, callback, error);
      }
    });

    socket.on('joinRoom', (payload = {}, callback) => {
      if (socket.data.roomCode) {
        fail(socket, callback, new GameError('Leave your current room before joining another.'));
        return;
      }
      try {
        const { room, player } = manager.joinRoom({ code: payload.code, name: payload.name, socketId: socket.id });
        bind(socket, room, player);
        reply(callback, {
          ok: true,
          roomCode: room.code,
          playerId: player.id,
          reconnectToken: player.reconnectToken,
          state: manager.stateFor(room, player.id)
        });
        sendState(room);
      } catch (error) {
        fail(socket, callback, error);
      }
    });

    socket.on('reconnectRoom', (payload = {}, callback) => {
      if (socket.data.roomCode) {
        fail(socket, callback, new GameError('You are already connected to a room.'));
        return;
      }
      try {
        const { room, player } = manager.reconnect({
          code: payload.roomCode,
          playerId: playerIdFrom(payload),
          token: payload.token,
          socketId: socket.id
        });
        bind(socket, room, player);
        reply(callback, { ok: true, roomCode: room.code, playerId: player.id, state: manager.stateFor(room, player.id) });
        sendState(room);
      } catch (error) {
        fail(socket, callback, error);
      }
    });

    socket.on('startGame', (callback) => perform(socket, callback, (room, player) => {
      manager.startGame(room, player.id);
      return { roomCode: room.code };
    }));

    socket.on('placeArmies', (payload = {}, callback) => perform(socket, callback, (room, player) => {
      manager.placeArmies(room, player.id, payload);
      return { roomCode: room.code };
    }));

    socket.on('attack', (payload = {}, callback) => {
      const outcome = perform(socket, callback, (room, player) => {
        const result = manager.attack(room, player.id, payload);
        return { roomCode: room.code, battle: result };
      });
      if (outcome && outcome.result.battle) {
        io.to(outcome.room.code).emit('battleResult', outcome.result.battle);
      }
    });

    socket.on('fortify', (payload = {}, callback) => perform(socket, callback, (room, player) => {
      manager.fortify(room, player.id, payload);
      return { roomCode: room.code };
    }));

    socket.on('endTurn', (callback) => perform(socket, callback, (room, player) => {
      manager.endTurn(room, player.id);
      return { roomCode: room.code };
    }));

    socket.on('returnToLobby', (callback) => perform(socket, callback, (room, player) => {
      manager.returnToLobby(room, player.id);
      return { roomCode: room.code };
    }));

    socket.on('restartGame', (callback) => perform(socket, callback, (room, player) => {
      manager.restartGame(room, player.id);
      return { roomCode: room.code };
    }));

    socket.on('leaveRoom', (callback) => {
      try {
        const { room, player } = context(socket);
        const result = manager.leaveRoom({ room, player });
        socket.leave(room.code);
        socket.data = {};
        reply(callback, { ok: true, removed: result.removed });
        sendState(room);
      } catch (error) {
        fail(socket, callback, error);
      }
    });

    socket.on('disconnect', () => {
      try {
        const room = manager.getRoom(socket.data.roomCode);
        const player = room ? room.players.find((candidate) => candidate.id === socket.data.playerId) : null;
        if (room && player && manager.disconnect({ room, player, socketId: socket.id })) sendState(room);
      } catch (error) {
        console.error(error);
      }
    });
  });

  return { server, io, manager };
}

function playerIdFrom(payload) {
  return payload.playerId;
}

if (require.main === module) {
  const { server } = createGameServer();
  const port = Number(process.env.PORT || 3000);
  const host = process.env.HOST || '127.0.0.1';
  server.listen(port, host, () => {
    console.log(`Territory Conquest listening on http://${host}:${port}`);
  });
}

module.exports = { createGameServer };
