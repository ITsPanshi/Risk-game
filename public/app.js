(() => {
  const { REGIONS, TERRITORIES, TERRITORY_BY_ID, ADJACENCY } = window.GameMap;
  const SESSION_KEY = 'territory-conquest-session-v1';
  const NAME_KEY = 'territory-conquest-name-v1';
  const SOUND_KEY = 'territory-conquest-sound-v1';
  const REGION_LABELS = {
    nordia: { x: 220, y: 42 },
    aurelia: { x: 220, y: 315 },
    verdant: { x: 220, y: 570 },
    khet: { x: 950, y: 42 },
    sarab: { x: 620, y: 315 },
    pelagos: { x: 920, y: 585 }
  };
  const PHASE_LABELS = { reinforcement: 'Reinforcement', attack: 'Attack', fortify: 'Fortify', finished: 'Conquest complete' };
  const el = {};
  const state = {
    socket: null,
    game: null,
    session: readSession(),
    selectedId: null,
    sourceId: null,
    targetId: null,
    soundEnabled: localStorage.getItem(SOUND_KEY) !== 'off',
    audioContext: null,
    reconnecting: false,
    lastTurnKey: null,
    lastWinnerId: null
  };

  function readSession() {
    try {
      return JSON.parse(localStorage.getItem(SESSION_KEY) || 'null');
    } catch {
      return null;
    }
  }

  function cacheElements() {
    const ids = [
      'connectionBadge', 'soundToggle', 'leaveButton', 'menuScreen', 'lobbyScreen', 'gameScreen',
      'playerName', 'createRoomButton', 'joinForm', 'roomCodeInput', 'roomCodeLabel', 'copyCodeButton',
      'lobbyPlayerCount', 'lobbyPlayers', 'lobbyRegions', 'startGameButton', 'hostHint', 'turnDot',
      'turnPlayerLabel', 'phaseBadge', 'turnCounter', 'endTurnButton', 'gamePlayerCount', 'gamePlayers',
      'regionProgress', 'worldMap', 'mapHint', 'selectionInfo', 'ordersTitle', 'turnMessage', 'armyAmountLabel',
      'armyAmount', 'primaryActionButton', 'clearSelectionButton', 'battleLog', 'victoryOverlay', 'winnerLabel',
      'winnerDescription', 'returnLobbyButton', 'playAgainButton', 'playAgainHint', 'toastContainer'
    ];
    for (const id of ids) el[id] = document.getElementById(id);
  }

  function init() {
    cacheElements();
    el.playerName.value = localStorage.getItem(NAME_KEY) || state.session?.name || '';
    el.roomCodeInput.value = state.session?.roomCode || '';
    updateSoundButton();
    renderRegionLegend();
    bindEvents();
    state.socket = io();
    state.socket.on('connect', () => {
      updateConnectionBadge();
      if (state.session) reconnect();
    });
    state.socket.on('disconnect', () => {
      updateConnectionBadge();
      toast('Connection lost. Reconnecting…', 'error');
    });
    state.socket.on('gameState', acceptState);
    state.socket.on('battleResult', (battle) => {
      playSound('attack');
      if (battle.conquered) toast(`Territory conquered: ${TERRITORY_BY_ID[battle.to].name}`, 'success');
    });
    state.socket.on('actionError', ({ message }) => toast(message, 'error'));
    render();
    if (state.session) reconnect();
  }

  function bindEvents() {
    el.createRoomButton.addEventListener('click', createRoom);
    el.joinForm.addEventListener('submit', joinRoom);
    el.roomCodeInput.addEventListener('input', () => {
      el.roomCodeInput.value = el.roomCodeInput.value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 5);
    });
    el.playerName.addEventListener('change', () => localStorage.setItem(NAME_KEY, el.playerName.value.trim()));
    el.soundToggle.addEventListener('click', toggleSound);
    el.leaveButton.addEventListener('click', leaveRoom);
    el.copyCodeButton.addEventListener('click', copyInviteCode);
    el.startGameButton.addEventListener('click', startGame);
    el.endTurnButton.addEventListener('click', endTurn);
    el.primaryActionButton.addEventListener('click', performPrimaryAction);
    el.armyAmount.addEventListener('input', renderActions);
    el.clearSelectionButton.addEventListener('click', clearSelection);
    el.returnLobbyButton.addEventListener('click', returnToLobby);
    el.playAgainButton.addEventListener('click', restartGame);
  }

  function playerName() {
    const name = el.playerName.value.trim().replace(/\s+/g, ' ').slice(0, 24);
    if (!name) {
      toast('Enter a callsign first.', 'error');
      el.playerName.focus();
      return null;
    }
    localStorage.setItem(NAME_KEY, name);
    return name;
  }

  async function createRoom() {
    const name = playerName();
    if (!name) return;
    el.createRoomButton.disabled = true;
    const response = await emitWithAck('createRoom', { name });
    el.createRoomButton.disabled = false;
    if (!response.ok) return toast(response.error, 'error');
    state.session = { roomCode: response.roomCode, playerId: response.playerId, reconnectToken: response.reconnectToken, name };
    saveSession();
    acceptState(response.state);
    toast(`Room ${response.roomCode} created. Invite your rivals!`, 'success');
  }

  async function joinRoom(event) {
    event.preventDefault();
    const name = playerName();
    if (!name) return;
    const code = el.roomCodeInput.value.trim().toUpperCase();
    if (code.length !== 5) return toast('Enter the 5-character room code.', 'error');
    const response = await emitWithAck('joinRoom', { name, code });
    if (!response.ok) return toast(response.error, 'error');
    state.session = { roomCode: response.roomCode, playerId: response.playerId, reconnectToken: response.reconnectToken, name };
    saveSession();
    acceptState(response.state);
    toast(`Joined room ${response.roomCode}.`, 'success');
  }

  async function reconnect() {
    if (state.reconnecting || !state.session || !state.socket.connected) return;
    state.reconnecting = true;
    const response = await emitWithAck('reconnectRoom', {
      roomCode: state.session.roomCode,
      playerId: state.session.playerId,
      token: state.session.reconnectToken
    });
    state.reconnecting = false;
    if (response.ok) {
      acceptState(response.state);
    } else {
      clearSession();
      state.game = null;
      clearSelection();
      render();
      toast('Your previous session could not be restored. Create or join a room.', 'error');
    }
  }

  function emitWithAck(event, payload) {
    return new Promise((resolve) => {
      let settled = false;
      const finish = (response) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve(response || { ok: false, error: 'The server returned an empty response.' });
      };
      const timer = setTimeout(() => finish({ ok: false, error: 'The server did not respond. Check your connection.' }), 8000);
      try {
        if (payload === undefined) state.socket.emit(event, finish);
        else state.socket.emit(event, payload, finish);
      } catch (error) {
        finish({ ok: false, error: error.message });
      }
    });
  }

  function acceptState(nextState) {
    if (!nextState) return;
    if (state.game && nextState.version < state.game.version) return;
    state.game = nextState;
    if (nextState.you?.playerId && state.session) {
      state.session.roomCode = nextState.roomCode;
      state.session.playerId = nextState.you.playerId;
      saveSession();
    }
    sanitizeSelection();
    render();
  }

  function saveSession() {
    if (state.session) localStorage.setItem(SESSION_KEY, JSON.stringify(state.session));
  }

  function clearSession() {
    state.session = null;
    localStorage.removeItem(SESSION_KEY);
  }

  async function runAction(event, payload, onSuccess) {
    const response = await emitWithAck(event, payload);
    if (!response.ok) {
      toast(response.error, 'error');
      return null;
    }
    if (onSuccess) onSuccess(response);
    if (response.state) acceptState(response.state);
    return response;
  }

  function startGame() {
    runAction('startGame', undefined, () => {
      clearSelection();
      playSound('turn');
    });
  }

  function endTurn() {
    runAction('endTurn', undefined, () => {
      clearSelection();
      playSound('turn');
    });
  }

  function leaveRoom() {
    runAction('leaveRoom', undefined, () => {
      clearSession();
      state.game = null;
      state.lastTurnKey = null;
      state.lastWinnerId = null;
      clearSelection();
      render();
      toast('You left the room.', 'success');
    });
  }

  function returnToLobby() {
    runAction('returnToLobby', undefined, () => {
      clearSelection();
      state.lastWinnerId = null;
    });
  }

  function restartGame() {
    runAction('restartGame', undefined, () => {
      clearSelection();
      state.lastWinnerId = null;
      playSound('turn');
    });
  }

  async function performPrimaryAction() {
    const game = state.game;
    if (!game?.you.canAct || el.primaryActionButton.disabled) return;
    const me = game.you.playerId;
    const amount = Number(el.armyAmount.value);
    if (game.phase === 'reinforcement') {
      if (!state.selectedId) return;
      await runAction('placeArmies', { territoryId: state.selectedId, armies: amount }, () => {
        el.armyAmount.value = '1';
      });
    } else if (game.phase === 'attack') {
      if (!state.sourceId || !state.targetId) return;
      await runAction('attack', { from: state.sourceId, to: state.targetId }, (response) => {
        state.targetId = null;
        const source = response.state?.territories[state.sourceId];
        if (!source || source.ownerId !== me || source.armies < 2) state.sourceId = null;
      });
    } else if (game.phase === 'fortify') {
      if (!state.sourceId || !state.targetId) return;
      await runAction('fortify', { from: state.sourceId, to: state.targetId, armies: amount }, () => {
        state.sourceId = null;
        state.targetId = null;
        el.armyAmount.value = '1';
      });
    }
  }

  function selectTerritory(id) {
    const game = state.game;
    if (!game?.territories[id]) return;
    const territory = game.territories[id];
    const me = game.you.playerId;
    state.selectedId = id;
    if (game.you.canAct && game.status === 'playing') {
      if (game.phase === 'reinforcement') {
        state.sourceId = territory.ownerId === me ? id : null;
        state.targetId = null;
      } else if (game.phase === 'attack') {
        if (territory.ownerId === me) {
          state.sourceId = territory.armies > 1 ? id : null;
          state.targetId = null;
        } else if (state.sourceId && ADJACENCY[state.sourceId].includes(id)) {
          state.targetId = id;
        } else {
          state.sourceId = null;
          state.targetId = null;
        }
      } else if (game.phase === 'fortify') {
        if (territory.ownerId === me) {
          if (state.sourceId && state.sourceId !== id && ADJACENCY[state.sourceId].includes(id)) {
            state.targetId = id;
          } else {
            state.sourceId = id;
            state.targetId = null;
          }
        } else {
          state.targetId = null;
        }
      }
    } else {
      state.sourceId = null;
      state.targetId = null;
    }
    playSound('select');
    renderMap();
    renderSelection();
    renderActions();
  }

  function clearSelection() {
    state.selectedId = null;
    state.sourceId = null;
    state.targetId = null;
    if (el.worldMap) {
      renderMap();
      renderSelection();
      renderActions();
    }
  }

  function sanitizeSelection() {
    const territories = state.game?.territories || {};
    if (state.selectedId && !territories[state.selectedId]) state.selectedId = null;
    if (state.sourceId && (!territories[state.sourceId] || territories[state.sourceId].ownerId !== state.game?.you.playerId)) state.sourceId = null;
    if (state.targetId && !territories[state.targetId]) state.targetId = null;
  }

  function render() {
    const game = state.game;
    updateConnectionBadge();
    el.leaveButton.hidden = !game;
    el.menuScreen.hidden = Boolean(game);
    el.lobbyScreen.hidden = !game || game.status !== 'lobby';
    el.gameScreen.hidden = !game || game.status === 'lobby';
    if (!game) {
      el.victoryOverlay.hidden = true;
      return;
    }
    if (game.status === 'lobby') renderLobby();
    else renderGame();
    el.victoryOverlay.hidden = game.status !== 'finished';
    if (game.status === 'finished') renderVictory();
  }

  function renderLobby() {
    const game = state.game;
    el.roomCodeLabel.textContent = game.roomCode;
    el.roomCodeInput.value = game.roomCode;
    el.lobbyPlayerCount.textContent = `${game.players.length}/6`;
    el.lobbyPlayers.innerHTML = game.players.map((player) => playerListItem(player, true)).join('');
    const connected = game.players.filter((player) => player.connected).length;
    const isHost = game.you.isHost;
    el.startGameButton.disabled = !isHost || game.players.length < 2 || connected < 2;
    el.startGameButton.innerHTML = isHost ? 'Start conquest <span>→</span>' : 'Waiting for host';
    el.hostHint.textContent = isHost
      ? connected < 2 ? 'At least two connected players are required.' : 'You are the host. Starting deals all 42 territories.'
      : 'Only the host can start the match.';
  }

  function renderGame() {
    const game = state.game;
    const current = game.players.find((player) => player.id === game.currentPlayerId);
    el.turnPlayerLabel.textContent = current ? current.name : '—';
    el.turnPlayerLabel.style.color = current?.color || '';
    el.turnDot.style.background = current?.color || 'var(--accent)';
    el.phaseBadge.textContent = PHASE_LABELS[game.phase] || game.phase;
    el.turnCounter.textContent = `Turn ${game.turnNumber}`;
    el.endTurnButton.disabled = !game.you.canAct || game.status !== 'playing';
    el.endTurnButton.textContent = game.phase === 'reinforcement' ? 'End reinforcement' : game.phase === 'attack' ? 'End attacks' : 'End turn';
    el.gamePlayerCount.textContent = `${game.players.filter((player) => !player.eliminated).length} active`;
    el.gamePlayers.innerHTML = game.players.map((player) => playerListItem(player, false)).join('');
    renderRegionProgress();
    renderMap();
    renderSelection();
    renderActions();
    renderLog();
    const turnKey = `${game.currentPlayerId}:${game.turnNumber}:${game.phase}`;
    if (state.lastTurnKey && state.lastTurnKey !== turnKey && game.status === 'playing') playSound('turn');
    state.lastTurnKey = turnKey;
  }

  function playerListItem(player, lobby) {
    const game = state.game;
    const isCurrent = game && game.currentPlayerId === player.id && game.status === 'playing';
    const tags = [];
    if (player.id === game.hostId) tags.push('<span class="player-tag host">Host</span>');
    if (isCurrent) tags.push('<span class="player-tag host">Turn</span>');
    if (!player.connected) tags.push('<span class="player-tag offline">Offline</span>');
    if (player.eliminated) tags.push('<span class="player-tag eliminated">Out</span>');
    const detail = lobby ? (player.connected ? 'Ready for deployment' : 'Connection lost') : `${player.territoryCount} territories · ${player.armyCount} armies`;
    return `<li>
      <span class="player-avatar" style="background:${escapeHtml(player.color)}">${escapeHtml(initials(player.name))}</span>
      <span class="connection-dot ${player.connected ? '' : 'offline'}"></span>
      <span class="player-identity"><strong>${escapeHtml(player.name)}</strong><small>${escapeHtml(detail)}</small></span>
      <span class="player-tags">${tags.join('')}</span>
    </li>`;
  }

  function renderRegionLegend() {
    el.lobbyRegions.innerHTML = REGIONS.map((region) => `<span>${escapeHtml(region.name)} <b>+${region.bonus}</b></span>`).join('');
  }

  function renderRegionProgress() {
    const game = state.game;
    const me = game.you.playerId;
    el.regionProgress.innerHTML = REGIONS.map((region) => {
      const territories = TERRITORIES.filter((territory) => territory.region === region.id);
      const controlled = territories.filter((territory) => game.territories[territory.id]?.ownerId === me).length;
      const percent = Math.round((controlled / territories.length) * 100);
      return `<div class="region-row"><strong>${escapeHtml(region.name)}</strong><b>+${region.bonus}</b><span>${controlled}/${territories.length}</span><div class="region-track"><i style="width:${percent}%"></i></div></div>`;
    }).join('');
  }

  function renderMap() {
    const game = state.game;
    if (!game || !el.worldMap) return;
    const me = game.you.playerId;
    const fragment = document.createDocumentFragment();
    for (const territory of TERRITORIES) {
      const ownership = game.territories[territory.id];
      if (!ownership) continue;
      const owner = game.players.find((player) => player.id === ownership.ownerId);
      const polygon = document.createElementNS('http://www.w3.org/2000/svg', 'polygon');
      polygon.setAttribute('points', territory.points);
      polygon.setAttribute('fill', owner?.color || '#475569');
      polygon.setAttribute('fill-opacity', owner?.eliminated ? '0.38' : '0.82');
      polygon.setAttribute('class', territoryClasses(territory.id, ownership, me));
      polygon.setAttribute('tabindex', '0');
      polygon.setAttribute('role', 'button');
      polygon.setAttribute('aria-label', `${territory.name}, ${owner?.name || 'neutral'}, ${ownership.armies} armies`);
      const title = document.createElementNS('http://www.w3.org/2000/svg', 'title');
      title.textContent = `${territory.name} · ${regionName(territory.region)} · ${owner?.name || 'Neutral'} · ${ownership.armies} armies`;
      polygon.appendChild(title);
      polygon.addEventListener('click', () => selectTerritory(territory.id));
      polygon.addEventListener('keydown', (event) => {
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault();
          selectTerritory(territory.id);
        }
      });
      polygon.addEventListener('mouseenter', () => {
        el.mapHint.textContent = `${territory.name} · ${ownership.armies} armies`;
      });
      polygon.addEventListener('mouseleave', () => {
        el.mapHint.textContent = 'Hover for intelligence';
      });
      fragment.appendChild(polygon);
      const count = document.createElementNS('http://www.w3.org/2000/svg', 'text');
      count.setAttribute('x', territory.label.x);
      count.setAttribute('y', territory.label.y);
      count.setAttribute('class', 'army-count');
      count.textContent = ownership.armies;
      fragment.appendChild(count);
    }
    for (const region of REGIONS) {
      const label = REGION_LABELS[region.id];
      const text = document.createElementNS('http://www.w3.org/2000/svg', 'text');
      text.setAttribute('x', label.x);
      text.setAttribute('y', label.y);
      text.setAttribute('class', 'region-label');
      text.textContent = region.name;
      fragment.appendChild(text);
    }
    el.worldMap.replaceChildren(fragment);
  }

  function territoryClasses(id, ownership, me) {
    const classes = ['territory'];
    const game = state.game;
    if (ownership.ownerId === me && game.you.canAct) classes.push('selectable');
    if (id === state.selectedId) classes.push('selected');
    if (id === state.sourceId) classes.push('source');
    if (id === state.targetId) classes.push('target');
    if (game.you.canAct && state.sourceId && state.targetId !== id && ADJACENCY[state.sourceId]?.includes(id)) {
      const target = game.territories[id];
      if ((game.phase === 'attack' && target.ownerId !== me) || (game.phase === 'fortify' && target.ownerId === me)) classes.push('targetable');
    }
    const owner = game.players.find((player) => player.id === ownership.ownerId);
    if (owner?.eliminated) classes.push('eliminated');
    return classes.join(' ');
  }

  function renderSelection() {
    const game = state.game;
    if (!game || !state.selectedId || !game.territories[state.selectedId]) {
      el.selectionInfo.innerHTML = '<span class="muted">Select a territory to inspect its owner, armies, and borders.</span>';
      return;
    }
    const territory = TERRITORY_BY_ID[state.selectedId];
    const ownership = game.territories[state.selectedId];
    const owner = game.players.find((player) => player.id === ownership.ownerId);
    const source = state.sourceId ? TERRITORY_BY_ID[state.sourceId] : null;
    const target = state.targetId ? TERRITORY_BY_ID[state.targetId] : null;
    const route = source && target ? `<br><span class="muted">Orders: ${escapeHtml(source.name)} → ${escapeHtml(target.name)}</span>` : '';
    el.selectionInfo.innerHTML = `<div class="selection-title"><strong>${escapeHtml(territory.name)}</strong><b>+${regionBonus(territory.region)} region bonus</b></div>
      <span>${escapeHtml(regionName(territory.region))} · Owner: <strong style="color:${escapeHtml(owner?.color || '#94a3b8')}">${escapeHtml(owner?.name || 'Neutral')}</strong> · ${ownership.armies} armies${route}</span>`;
  }

  function renderActions() {
    const game = state.game;
    if (!game) return;
    const phase = game.phase;
    const canAct = game.you.canAct && game.status === 'playing';
    const me = game.you.playerId;
    const selected = state.selectedId ? game.territories[state.selectedId] : null;
    const source = state.sourceId ? game.territories[state.sourceId] : null;
    const target = state.targetId ? game.territories[state.targetId] : null;
    let amount = Number(el.armyAmount.value);
    let title = PHASE_LABELS[phase] || 'Orders';
    let button = 'Place armies';
    let disabled = true;
    let amountDisabled = !canAct;
    let message = canAct ? 'Select a territory on the map to issue orders.' : `Waiting for ${game.players.find((player) => player.id === game.currentPlayerId)?.name || 'the current player'}…`;
    el.armyAmountLabel.textContent = 'Armies to place';
    el.armyAmount.max = '1';

    if (phase === 'reinforcement') {
      const pending = game.pendingReinforcements;
      el.armyAmount.max = String(Math.max(1, pending));
      if (document.activeElement !== el.armyAmount) el.armyAmount.value = pending > 0 ? String(Math.min(pending, Math.max(1, amount || 1))) : '1';
      amount = Number(el.armyAmount.value);
      amountDisabled = !canAct || pending <= 0;
      disabled = !(canAct && selected?.ownerId === me && pending > 0 && Number.isInteger(amount) && amount > 0 && amount <= pending);
      message = canAct ? `You have ${pending} reinforcement ${pending === 1 ? 'army' : 'armies'} to deploy.` : message;
    } else if (phase === 'attack') {
      title = 'Attack phase';
      button = 'Roll battle';
      amountDisabled = true;
      el.armyAmountLabel.textContent = 'Server dice';
      if (source) el.armyAmount.value = String(Math.min(3, Math.max(1, source.armies - 1)));
      disabled = !(canAct && source && target && source.armies > 1);
      message = canAct ? (source && target ? `Attack ${TERRITORY_BY_ID[state.targetId]?.name || 'target'}? The server will roll the dice.` : 'Select your source territory, then an adjacent enemy.') : message;
    } else if (phase === 'fortify') {
      title = 'Fortify phase';
      button = 'Move armies';
      el.armyAmount.max = source ? String(Math.max(1, source.armies - 1)) : '1';
      disabled = !(canAct && source && target && Number.isInteger(amount) && amount > 0 && amount < source.armies);
      message = canAct ? (source && target ? `Move armies from ${TERRITORY_BY_ID[state.sourceId].name} to ${TERRITORY_BY_ID[state.targetId].name}.` : 'Select your source, then an adjacent friendly territory.') : message;
    } else {
      message = 'The conquest is complete.';
    }
    el.ordersTitle.textContent = title;
    el.turnMessage.textContent = message;
    el.primaryActionButton.textContent = button;
    el.primaryActionButton.disabled = disabled;
    el.armyAmount.disabled = amountDisabled;
    el.armyAmount.style.display = phase === 'attack' ? 'none' : '';
    el.armyAmountLabel.style.display = phase === 'attack' ? 'none' : '';
    document.querySelectorAll('.phase-steps span').forEach((step) => {
      const stepPhase = step.dataset.phase;
      step.classList.toggle('active', stepPhase === phase);
      const order = ['reinforcement', 'attack', 'fortify'];
      step.classList.toggle('done', order.indexOf(stepPhase) < order.indexOf(phase));
    });
  }

  function renderLog() {
    const entries = [...state.game.log].reverse().slice(0, 18);
    el.battleLog.innerHTML = entries.length ? entries.map((entry) => `<li><time>${escapeHtml(formatTime(entry.at))}</time>${escapeHtml(entry.message)}</li>`).join('') : '<li class="muted">No orders yet. The conquest is waiting.</li>';
  }

  function renderVictory() {
    const game = state.game;
    const winner = game.players.find((player) => player.id === game.winnerId);
    el.winnerLabel.textContent = winner ? `${winner.name} wins!` : 'Conquest complete';
    el.winnerLabel.style.color = winner?.color || 'var(--accent-bright)';
    el.winnerDescription.textContent = winner ? `${winner.name} controls the last remaining territory and commands the world.` : 'No players remain standing.';
    el.playAgainButton.disabled = !game.you.isHost || game.players.filter((player) => !player.left).length < 2;
    el.playAgainHint.textContent = game.you.isHost ? 'You are the host. Start a fresh match with the same players.' : 'Only the host can start another match. You can return to the lobby.';
    if (state.lastWinnerId !== game.winnerId) {
      state.lastWinnerId = game.winnerId;
      playSound('victory');
    }
  }

  function updateConnectionBadge() {
    const online = Boolean(state.socket?.connected);
    el.connectionBadge.classList.toggle('online', online);
    el.connectionBadge.classList.toggle('offline', !online);
    el.connectionBadge.innerHTML = `<i></i>${online ? 'Live' : 'Offline'}`;
  }

  function updateSoundButton() {
    el.soundToggle.textContent = `Sound: ${state.soundEnabled ? 'on' : 'off'}`;
    el.soundToggle.setAttribute('aria-pressed', String(state.soundEnabled));
  }

  function toggleSound() {
    state.soundEnabled = !state.soundEnabled;
    localStorage.setItem(SOUND_KEY, state.soundEnabled ? 'on' : 'off');
    updateSoundButton();
    if (state.soundEnabled) playSound('select');
  }

  async function copyInviteCode() {
    const code = state.game?.roomCode;
    if (!code) return;
    try {
      await navigator.clipboard.writeText(code);
      toast(`Invite code ${code} copied.`, 'success');
    } catch {
      toast(`Share this invite code: ${code}`, 'success');
    }
  }

  function playSound(name) {
    if (!state.soundEnabled) return;
    try {
      const AudioContext = window.AudioContext || window.webkitAudioContext;
      if (!AudioContext) return;
      if (!state.audioContext) state.audioContext = new AudioContext();
      if (state.audioContext.state === 'suspended') state.audioContext.resume();
      const now = state.audioContext.currentTime;
      const tone = (frequency, offset, duration, type = 'sine', volume = 0.025) => {
        const oscillator = state.audioContext.createOscillator();
        const gain = state.audioContext.createGain();
        oscillator.type = type;
        oscillator.frequency.setValueAtTime(frequency, now + offset);
        gain.gain.setValueAtTime(volume, now + offset);
        gain.gain.exponentialRampToValueAtTime(0.0001, now + offset + duration);
        oscillator.connect(gain);
        gain.connect(state.audioContext.destination);
        oscillator.start(now + offset);
        oscillator.stop(now + offset + duration);
      };
      if (name === 'select') tone(520, 0, 0.06, 'sine', 0.015);
      if (name === 'attack') { tone(160, 0, 0.12, 'sawtooth', 0.025); tone(90, 0.07, 0.16, 'square', 0.018); }
      if (name === 'turn') { tone(440, 0, 0.09); tone(660, 0.1, 0.12); }
      if (name === 'victory') { tone(523, 0, 0.18); tone(659, 0.16, 0.18); tone(784, 0.32, 0.35); }
    } catch {
      return;
    }
  }

  function toast(message, type = '') {
    const node = document.createElement('div');
    node.className = `toast ${type}`;
    node.textContent = message;
    el.toastContainer.appendChild(node);
    setTimeout(() => node.remove(), 4500);
  }

  function formatTime(timestamp) {
    return new Date(timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  }

  function initials(name) {
    return name.split(' ').map((part) => part[0]).join('').slice(0, 2).toUpperCase();
  }

  function regionName(id) {
    return REGIONS.find((region) => region.id === id)?.name || id;
  }

  function regionBonus(id) {
    return REGIONS.find((region) => region.id === id)?.bonus || 0;
  }

  function escapeHtml(value) {
    return String(value ?? '').replace(/[&<>'"]/g, (character) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', "'": '&#39;', '"': '&quot;' }[character]));
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
