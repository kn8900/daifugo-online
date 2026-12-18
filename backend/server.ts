import express from 'express';
import { createServer } from 'http';
import { Server, Socket } from 'socket.io';
import cors from 'cors';
import path from 'path';
import {
  addLog,
  chooseCpuCards,
  DEFAULT_RULES,
  isStrengthReversed,
  passTurn,
  playCards,
  removePlayerFromRoom,
  resolveCardExchange,
  resolvePendingAction,
  sortHand,
  startNewGame,
} from './gameLogic';
import { GameRules, Player, RoomState } from './types';

const app = express();
app.use(cors());
const distPath = path.resolve(__dirname, '../frontend/dist');
app.use(express.static(distPath));
app.use((_req, res) => { res.sendFile(path.join(distPath, 'index.html')); });

const httpServer = createServer(app);
const io = new Server(httpServer, { cors: { origin: '*', methods: ['GET', 'POST'] } });

const rooms = new Map<string, RoomState>();
const cpuTimers = new Map<string, NodeJS.Timeout>();

function broadcastRoom(room: RoomState): void {
  io.to(room.roomId).emit('roomState', room);
  scheduleAutomatedActions(room);
}

function clearCpuTimer(roomId: string): void {
  const existing = cpuTimers.get(roomId);
  if (existing) { clearTimeout(existing); cpuTimers.delete(roomId); }
}

function transferHostIfNeeded(room: RoomState, leavingPlayerId: string): void {
  if (room.hostId !== leavingPlayerId) return;
  const nextHost =
    room.players.find((p) => !p.isBotSeat && p.id !== leavingPlayerId && p.connected && !p.isCpu) ||
    room.players.find((p) => !p.isBotSeat && p.id !== leavingPlayerId && p.connected) ||
    room.players.find((p) => !p.isBotSeat && p.id !== leavingPlayerId);
  if (nextHost) {
    room.hostId = nextHost.id;
    addLog(room, `👑 ${nextHost.originalName} が新しいホストになりました。`);
  }
}

function scheduleAutomatedActions(room: RoomState): void {
  clearCpuTimer(room.roomId);
  if (room.status !== 'playing') return;

  const cpuExchange = room.pendingExchanges.find((ex) => {
    const p = room.players.find((pl) => pl.id === ex.fromPlayerId);
    return p?.isCpu;
  });
  if (cpuExchange) {
    const timer = setTimeout(() => {
      const currentRoom = rooms.get(room.roomId);
      if (!currentRoom || currentRoom.status !== 'playing') return;
      const p = currentRoom.players.find((pl) => pl.id === cpuExchange.fromPlayerId);
      if (!p || !p.isCpu) return;
      const weakest = sortHand(p.hand, isStrengthReversed(currentRoom)).slice(0, cpuExchange.count).map((c) => c.id);
      resolveCardExchange(currentRoom, p.id, weakest);
      broadcastRoom(currentRoom);
    }, 600);
    cpuTimers.set(room.roomId, timer);
    return;
  }

  if (room.pendingExchanges.length > 0) return;

  if (room.pendingAction) {
    const actor = room.players.find((p) => p.id === room.pendingAction?.playerId);
    if (actor && actor.isCpu) {
      const timer = setTimeout(() => {
        const currentRoom = rooms.get(room.roomId);
        if (!currentRoom || !currentRoom.pendingAction) return;
        const p = currentRoom.players.find((pl) => pl.id === currentRoom.pendingAction?.playerId);
        if (!p || !p.isCpu) return;
        const weakest = sortHand(p.hand, isStrengthReversed(currentRoom)).slice(0, currentRoom.pendingAction.count).map((c) => c.id);
        resolvePendingAction(currentRoom, p.id, weakest);
        broadcastRoom(currentRoom);
      }, 700);
      cpuTimers.set(room.roomId, timer);
    }
    return;
  }

  const currentPlayer = room.players[room.currentTurnIndex];
  if (currentPlayer && currentPlayer.isCpu && currentPlayer.finishOrder === null && !currentPlayer.isSpectator) {
    const timer = setTimeout(() => {
      const currentRoom = rooms.get(room.roomId);
      if (!currentRoom || currentRoom.status !== 'playing') return;
      const active = currentRoom.players[currentRoom.currentTurnIndex];
      if (!active || !active.isCpu || active.id !== currentPlayer.id) return;

      const chosen = chooseCpuCards(currentRoom, active);
      if (chosen && chosen.length > 0) {
        const res = playCards(currentRoom, active.id, chosen);
        if (!res.ok) passTurn(currentRoom, active.id, false);
      } else {
        passTurn(currentRoom, active.id, false);
      }
      broadcastRoom(currentRoom);
    }, 850);
    cpuTimers.set(room.roomId, timer);
  }
}

function findPlayerBySocket(socketId: string): { room: RoomState; player: Player } | null {
  for (const room of rooms.values()) {
    const player = room.players.find((p) => p.socketId === socketId);
    if (player) return { room, player };
  }
  return null;
}

io.on('connection', (socket: Socket) => {
  socket.on('createRoom', ({ roomId, playerName, playerToken }: { roomId: string; playerName: string; playerToken: string }) => {
    const cleanRoomId = (roomId || 'ROOM1').trim().toUpperCase();
    const cleanName = (playerName || 'ホスト').trim() || 'ホスト';
    const token = playerToken || socket.id;
    if (rooms.has(cleanRoomId)) {
      socket.emit('errorMessage', 'そのルームIDはすでに使われています。「部屋に入る」をお試しください。');
      return;
    }
    const hostPlayer: Player = {
      id: token, token, socketId: socket.id, name: cleanName, originalName: cleanName,
      isCpu: false, isBotSeat: false, connected: true, isSpectator: false, receivedCards: null,
      hand: [], finishOrder: null, rank: null, score: 0, isFoulFinished: false,
    };
    const newRoom: RoomState = {
      roomId: cleanRoomId, hostId: hostPlayer.id, status: 'waiting', players: [hostPlayer],
      rules: { ...DEFAULT_RULES }, deckCount: 1, gameCount: 0, currentTurnIndex: 0,
      tableCards: [], lastPlayPlayerId: null, isRevolution: false, isElevenBack: false,
      suitLock: null, pendingAction: null, pendingActionQueue: [], pendingExchanges: [],
      previousDaifugoId: null, turnStartedAt: Date.now(), logs: [`ルーム ${cleanRoomId} を作成しました。`],
    };
    rooms.set(cleanRoomId, newRoom);
    socket.join(cleanRoomId);
    socket.emit('joinedSuccess', { roomId: cleanRoomId, playerId: hostPlayer.id });
    broadcastRoom(newRoom);
  });

  socket.on('joinRoom', ({ roomId, playerName, playerToken }: { roomId: string; playerName: string; playerToken: string }) => {
    const cleanRoomId = (roomId || '').trim().toUpperCase();
    const cleanName = (playerName || 'プレイヤー').trim() || 'プレイヤー';
    const token = playerToken || socket.id;
    const room = rooms.get(cleanRoomId);
    if (!room) {
      socket.emit('errorMessage', '指定されたルームが見つかりません。');
      return;
    }
    const existingSeat = room.players.find(
      (p) => !p.isBotSeat && (p.token === token || (!p.connected && p.originalName === cleanName))
    );
    if (existingSeat) {
      existingSeat.socketId = socket.id;
      existingSeat.connected = true;
      existingSeat.isCpu = false;
      existingSeat.name = existingSeat.originalName;
      socket.join(cleanRoomId);
      addLog(room, `🔄 ${existingSeat.originalName} が再接続し、プレイヤー操作に復帰しました！`);
      socket.emit('joinedSuccess', { roomId: cleanRoomId, playerId: existingSeat.id });
      broadcastRoom(room);
      return;
    }

    const maxPlayers = 54 * room.deckCount;
    if (room.players.length >= maxPlayers) {
      socket.emit('errorMessage', `定員（${maxPlayers}人）に達しています。`);
      return;
    }
    const isSpectator = room.status !== 'waiting';
    const newPlayer: Player = {
      id: token, token, socketId: socket.id, name: cleanName, originalName: cleanName,
      isCpu: false, isBotSeat: false, connected: true, isSpectator, receivedCards: null,
      hand: [], finishOrder: null, rank: null, score: 0, isFoulFinished: false,
    };
    room.players.push(newPlayer);
    socket.join(cleanRoomId);
    addLog(room, isSpectator ? `👀 ${cleanName} が観戦者として入室しました（次ゲームから参加します）。` : `${cleanName} が入室しました。`);
    socket.emit('joinedSuccess', { roomId: cleanRoomId, playerId: newPlayer.id });
    broadcastRoom(room);
  });

  socket.on('reconnectRoom', ({ roomId, playerToken, playerName }: { roomId: string; playerToken: string; playerName?: string }) => {
    const cleanRoomId = (roomId || '').trim().toUpperCase();
    const room = rooms.get(cleanRoomId);
    if (!room) { socket.emit('reconnectFailed'); return; }
    const seat = room.players.find(
      (p) => !p.isBotSeat && (p.token === playerToken || (playerName && !p.connected && p.originalName === playerName))
    );
    if (!seat) { socket.emit('reconnectFailed'); return; }
    seat.socketId = socket.id;
    seat.connected = true;
    seat.isCpu = false;
    seat.name = seat.originalName;
    socket.join(cleanRoomId);
    addLog(room, `🔄 ${seat.originalName} が再接続し、プレイヤー操作に復帰しました！`);
    socket.emit('joinedSuccess', { roomId: cleanRoomId, playerId: seat.id });
    broadcastRoom(room);
  });

  // CPUモード ON / OFF 切り替え
  socket.on('toggleCpuMode', ({ roomId }: { roomId: string }) => {
    const room = rooms.get(roomId);
    if (!room) return;
    const player = room.players.find((p) => p.socketId === socket.id);
    if (!player || player.isBotSeat || player.isSpectator) return;
    player.isCpu = !player.isCpu;
    player.name = player.isCpu ? `${player.originalName} (CPU)` : player.originalName;
    addLog(
      room,
      player.isCpu
        ? `🤖 ${player.originalName} がCPUモードをONにしました。`
        : `👤 ${player.originalName} が手動操作に戻りました。`
    );
    broadcastRoom(room);
  });

  // 一時退出（CPU代行に切り替えて離脱、再接続でプレイヤーに戻る）
  socket.on('tempLeaveRoom', ({ roomId }: { roomId: string }) => {
    const room = rooms.get(roomId);
    if (!room) return;
    const player = room.players.find((p) => p.socketId === socket.id);
    if (!player || player.isBotSeat) return;
    player.isCpu = true;
    player.connected = false;
    player.socketId = '';
    player.name = `${player.originalName} (CPU)`;
    transferHostIfNeeded(room, player.id);
    socket.leave(room.roomId);
    addLog(room, `⏸ ${player.originalName} が一時退出しました（CPU代行中・再接続で復帰可能）。`);
    socket.emit('leftRoom', { roomId: room.roomId, temporary: true });
    broadcastRoom(room);
  });

  // ロビー退出 / 途中退出（試合・部屋から完全に削除）
  socket.on('leaveRoom', ({ roomId }: { roomId: string }) => {
    const room = rooms.get(roomId);
    if (!room) {
      socket.emit('leftRoom', { roomId, temporary: false, fromLobby: false });
      return;
    }
    const player = room.players.find((p) => p.socketId === socket.id);
    if (!player) {
      socket.emit('leftRoom', { roomId, temporary: false, fromLobby: false });
      return;
    }
    const wasWaiting = room.status === 'waiting';
    socket.leave(room.roomId);
    transferHostIfNeeded(room, player.id);
    removePlayerFromRoom(room, player.id);
    socket.emit('leftRoom', { roomId: room.roomId, temporary: false, fromLobby: wasWaiting });

    if (room.players.filter((p) => !p.isBotSeat).length === 0) {
      clearCpuTimer(room.roomId);
      rooms.delete(room.roomId);
      return;
    }
    broadcastRoom(room);
  });

  // ロビーを終了（解散）する（ホスト専用）
  socket.on('closeLobby', ({ roomId }: { roomId: string }) => {
    const room = rooms.get(roomId);
    if (!room) {
      socket.emit('lobbyClosed', { roomId, message: 'ロビーはすでに終了しています。' });
      return;
    }
    const host = room.players.find((p) => p.id === room.hostId);
    if (!host || host.socketId !== socket.id) {
      socket.emit('errorMessage', 'ロビーを終了できるのはホストだけです。');
      return;
    }
    if (room.status !== 'waiting') {
      socket.emit('errorMessage', '試合中は「試合を途中終了」でロビーに戻ってから終了してください。');
      return;
    }
    clearCpuTimer(room.roomId);
    socket.to(room.roomId).emit('lobbyClosed', {
      roomId: room.roomId,
      message: 'ホストによりロビーが終了（解散）されました。',
    });
    socket.emit('lobbyClosed', {
      roomId: room.roomId,
      message: `ルーム ${room.roomId} を終了（解散）しました。`,
    });
    io.in(room.roomId).socketsLeave(room.roomId);
    rooms.delete(room.roomId);
  });

  socket.on('addCpu', ({ roomId }: { roomId: string }) => {
    const room = rooms.get(roomId);
    if (!room || room.status !== 'waiting') return;
    const host = room.players.find((p) => p.id === room.hostId);
    if (!host || host.socketId !== socket.id) return;
    if (room.players.length >= 54 * room.deckCount) return;
    const cpuNum = room.players.filter((p) => p.isBotSeat).length + 1;
    const cpuId = `cpu-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    const cpuPlayer: Player = {
      id: cpuId, token: cpuId, socketId: '', name: `CPU ${cpuNum}`, originalName: `CPU ${cpuNum}`,
      isCpu: true, isBotSeat: true, connected: true, isSpectator: false, receivedCards: null,
      hand: [], finishOrder: null, rank: null, score: 0, isFoulFinished: false,
    };
    room.players.push(cpuPlayer);
    broadcastRoom(room);
  });

  socket.on('kickPlayer', ({ roomId, targetPlayerId }: { roomId: string; targetPlayerId: string }) => {
    const room = rooms.get(roomId);
    if (!room) return;
    const host = room.players.find((p) => p.id === room.hostId);
    if (!host || host.socketId !== socket.id || targetPlayerId === room.hostId) return;
    const targetIdx = room.players.findIndex((p) => p.id === targetPlayerId);
    if (targetIdx === -1) return;
    const target = room.players[targetIdx];
    if (room.status === 'waiting') {
      if (target.socketId) io.to(target.socketId).emit('kickedFromLobby');
      room.players.splice(targetIdx, 1);
      addLog(room, `${target.name} を退出させました。`);
      broadcastRoom(room);
      return;
    }
    if (!target.isBotSeat && !target.isCpu) {
      if (target.socketId) { io.to(target.socketId).emit('kickedToCpu'); target.socketId = ''; }
      target.isCpu = true;
      target.connected = false;
      target.name = `${target.originalName} (CPU)`;
      addLog(room, `🤖 ${target.originalName} がCPU操作に交代しました。`);
      broadcastRoom(room);
    }
  });

  socket.on('updateRules', ({ roomId, rules }: { roomId: string; rules: GameRules }) => {
    const room = rooms.get(roomId);
    if (!room || room.status !== 'waiting') return;
    const host = room.players.find((p) => p.id === room.hostId);
    if (!host || host.socketId !== socket.id) return;
    room.rules = { ...rules };
    broadcastRoom(room);
  });

  socket.on('updateDeckCount', ({ roomId, deckCount }: { roomId: string; deckCount: number }) => {
    const room = rooms.get(roomId);
    if (!room || room.status !== 'waiting') return;
    const host = room.players.find((p) => p.id === room.hostId);
    if (!host || host.socketId !== socket.id) return;
    room.deckCount = Math.max(1, Math.min(5, Math.floor(deckCount || 1)));
    broadcastRoom(room);
  });

  socket.on('startGame', ({ roomId }: { roomId: string }) => {
    const room = rooms.get(roomId);
    if (!room || room.players.length < 2) return;
    const host = room.players.find((p) => p.id === room.hostId);
    if (!host || host.socketId !== socket.id) return;
    startNewGame(room);
    broadcastRoom(room);
  });

  socket.on('endGameMidMatch', ({ roomId }: { roomId: string }) => {
    const room = rooms.get(roomId);
    if (!room || room.status !== 'playing') return;
    const host = room.players.find((p) => p.id === room.hostId);
    if (!host || host.socketId !== socket.id) return;
    clearCpuTimer(room.roomId);
    room.status = 'waiting';
    room.tableCards = [];
    room.lastPlayPlayerId = null;
    room.isRevolution = false;
    room.isElevenBack = false;
    room.suitLock = null;
    room.pendingAction = null;
    room.pendingActionQueue = [];
    room.pendingExchanges = [];
    for (const p of room.players) { p.isSpectator = false; p.receivedCards = null; p.hand = []; p.finishOrder = null; p.isFoulFinished = false; }
    addLog(room, '🛑 ホストがゲームを途中終了し、ロビーに戻りました。');
    broadcastRoom(room);
  });

  socket.on('returnToLobby', ({ roomId }: { roomId: string }) => {
    const room = rooms.get(roomId);
    if (!room) return;
    const host = room.players.find((p) => p.id === room.hostId);
    if (!host || host.socketId !== socket.id) return;
    clearCpuTimer(room.roomId);
    room.status = 'waiting';
    room.gameCount = 0;
    room.tableCards = [];
    room.lastPlayPlayerId = null;
    room.isRevolution = false;
    room.isElevenBack = false;
    room.suitLock = null;
    room.pendingAction = null;
    room.pendingActionQueue = [];
    room.pendingExchanges = [];
    room.previousDaifugoId = null;
    for (const p of room.players) { p.isSpectator = false; p.receivedCards = null; p.hand = []; p.finishOrder = null; p.rank = null; p.score = 0; p.isFoulFinished = false; }
    addLog(room, 'ロビーに戻りました（スコアをリセットしました）。');
    broadcastRoom(room);
  });

  socket.on('playCards', ({ roomId, cardIds }: { roomId: string; cardIds: string[] }) => {
    const room = rooms.get(roomId);
    if (!room) return;
    const player = room.players.find((p) => p.socketId === socket.id);
    if (!player) return;
    const res = playCards(room, player.id, cardIds);
    if (!res.ok) { socket.emit('errorMessage', res.error || 'カードを出せません'); return; }
    broadcastRoom(room);
  });

  socket.on('passTurn', ({ roomId }: { roomId: string }) => {
    const room = rooms.get(roomId);
    if (!room) return;
    const player = room.players.find((p) => p.socketId === socket.id);
    if (!player) return;
    const res = passTurn(room, player.id, false);
    if (!res.ok) { socket.emit('errorMessage', res.error || 'パスできません'); return; }
    broadcastRoom(room);
  });

  socket.on('forcePass', ({ roomId }: { roomId: string }) => {
    const room = rooms.get(roomId);
    if (!room || room.status !== 'playing') return;
    const host = room.players.find((p) => p.id === room.hostId);
    if (!host || host.socketId !== socket.id) return;
    if (Date.now() - room.turnStartedAt < 14500) { socket.emit('errorMessage', 'まだ15秒経過していません。'); return; }

    if (room.pendingExchanges.length > 0) {
      const ex = room.pendingExchanges[0];
      const target = room.players.find((p) => p.id === ex.fromPlayerId);
      if (target) {
        const weakest = sortHand(target.hand, isStrengthReversed(room)).slice(0, ex.count).map((c) => c.id);
        resolveCardExchange(room, target.id, weakest);
        addLog(room, `⏱️ ホストが ${target.name} のカード交換を自動完了させました`);
        broadcastRoom(room);
      }
      return;
    }
    if (room.pendingAction) {
      const target = room.players.find((p) => p.id === room.pendingAction?.playerId);
      if (target) {
        const weakest = sortHand(target.hand, isStrengthReversed(room)).slice(0, room.pendingAction.count).map((c) => c.id);
        resolvePendingAction(room, target.id, weakest);
        addLog(room, `⏱️ ホストが ${target.name} の特殊効果を強制実行させました`);
        broadcastRoom(room);
      }
      return;
    }
    const currentPlayer = room.players[room.currentTurnIndex];
    if (currentPlayer && currentPlayer.finishOrder === null) {
      passTurn(room, currentPlayer.id, true);
      broadcastRoom(room);
    }
  });

  socket.on('resolveAction', ({ roomId, cardIds }: { roomId: string; cardIds: string[] }) => {
    const room = rooms.get(roomId);
    if (!room) return;
    const player = room.players.find((p) => p.socketId === socket.id);
    if (!player) return;
    const res = resolvePendingAction(room, player.id, cardIds);
    if (!res.ok) { socket.emit('errorMessage', res.error || '選択を確定できません'); return; }
    broadcastRoom(room);
  });

  socket.on('resolveExchange', ({ roomId, cardIds }: { roomId: string; cardIds: string[] }) => {
    const room = rooms.get(roomId);
    if (!room) return;
    const player = room.players.find((p) => p.socketId === socket.id);
    if (!player) return;
    if (resolveCardExchange(room, player.id, cardIds)) broadcastRoom(room);
  });

  socket.on('clearReceived', ({ roomId }: { roomId: string }) => {
    const room = rooms.get(roomId);
    if (!room) return;
    const player = room.players.find((p) => p.socketId === socket.id);
    if (player && player.receivedCards) {
      player.receivedCards = null;
      broadcastRoom(room);
    }
  });

  socket.on('disconnect', () => {
    const found = findPlayerBySocket(socket.id);
    if (!found) return;
    const { room, player } = found;
    player.connected = false;
    player.socketId = '';
    addLog(room, `📡 ${player.name} の接続が切れました。`);
    io.to(room.roomId).emit('roomState', room);
  });
});

const PORT = Number(process.env.PORT) || 3001;
httpServer.listen(PORT, () => { console.log(`大富豪サーバーがポート ${PORT} で起動しました`); });
