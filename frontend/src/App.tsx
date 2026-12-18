import { useEffect, useMemo, useRef, useState } from 'react';
import { io, Socket } from 'socket.io-client';
import { Card, GameRules, RoomState, Suit } from './types';

const RULE_LABELS: { key: keyof GameRules; label: string; desc: string }[] = [
  { key: 'revolution', label: '革命', desc: '4枚以上で強さ逆転' },
  { key: 'eightCut', label: '8切り', desc: '8を出すと場を流す' },
  { key: 'staircase', label: '階段', desc: '同スート3枚以上の連番' },
  { key: 'suitLock', label: 'しばり', desc: '同スートが続くと固定' },
  { key: 'elevenBack', label: '11バック', desc: 'Jで一時的に強さ逆転' },
  { key: 'spadeThreeReturn', label: 'スペ3返し', desc: 'JOKER単体に♠3で勝利' },
  { key: 'sevenPass', label: '7渡し', desc: '7の枚数分、次へ渡す' },
  { key: 'tenDiscard', label: '10捨て', desc: '10の枚数分、手札を捨てる' },
  { key: 'fiveSkip', label: '5飛ばし', desc: '5の枚数分、手番スキップ' },
  { key: 'foulFinish', label: '反則あがり', desc: '2/JOKER/8等であがり禁止' },
  { key: 'miyakoOchi', label: '都落ち', desc: '前大富豪が1位逃すと最下位' },
  { key: 'cardExchange', label: 'カード交換', desc: '2戦目以降に階級交換' },
];

function getOrCreateToken(): string {
  const saved = localStorage.getItem('daifugo_player_token');
  if (saved) return saved;
  const generated = `tk-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
  localStorage.setItem('daifugo_player_token', generated);
  return generated;
}

function getSuitSymbol(suit: Suit): string {
  switch (suit) {
    case 'spades': return '♠';
    case 'hearts': return '♥';
    case 'diamonds': return '♦';
    case 'clubs': return '♣';
    case 'joker': return '★';
  }
}

function getRankText(rank: number): string {
  switch (rank) {
    case 11: return 'J';
    case 12: return 'Q';
    case 13: return 'K';
    case 14: return 'A';
    case 15: return '2';
    case 16: return 'JOKER';
    default: return String(rank);
  }
}

function isRedSuit(suit: Suit): boolean {
  return suit === 'hearts' || suit === 'diamonds';
}

export default function App() {
  const [socket, setSocket] = useState<Socket | null>(null);
  const [connected, setConnected] = useState(false);
  const [room, setRoom] = useState<RoomState | null>(null);
  const [myPlayerId, setMyPlayerId] = useState<string>('');
  const [playerName, setPlayerName] = useState<string>(() => localStorage.getItem('daifugo_player_name') || '');
  const [roomIdInput, setRoomIdInput] = useState<string>(() => localStorage.getItem('daifugo_last_room') || 'ROOM1');
  const [savedSession, setSavedSession] = useState<{ roomId: string; playerName: string } | null>(() => {
    const r = localStorage.getItem('daifugo_last_room');
    const n = localStorage.getItem('daifugo_player_name');
    return r && n ? { roomId: r, playerName: n } : null;
  });
  const [isTempLeft, setIsTempLeft] = useState<boolean>(() => localStorage.getItem('daifugo_temp_left') === '1');

  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [toast, setToast] = useState<string | null>(null);
  const [confirmAction, setConfirmAction] = useState<'endMatch' | 'leave' | 'tempLeave' | 'leaveLobby' | 'closeLobby' | null>(null);
  const [nowMs, setNowMs] = useState<number>(() => Date.now());
  const [handViewMode, setHandViewMode] = useState<'grid' | 'scroll'>('grid');

  const playerTokenRef = useRef<string>(getOrCreateToken());

  const showToast = (msg: string) => {
    setToast(msg);
    setTimeout(() => setToast((prev) => (prev === msg ? null : prev)), 3500);
  };

  useEffect(() => {
    const backendUrl = window.location.origin.includes('-5173.')
      ? window.location.origin.replace('-5173.', '-3001.')
      : window.location.origin;
    const s = io(backendUrl, { transports: ['websocket', 'polling'], reconnection: true });

    s.on('connect', () => {
      setConnected(true);
      const lastRoom = localStorage.getItem('daifugo_last_room');
      const lastName = localStorage.getItem('daifugo_player_name');
      const tempLeft = localStorage.getItem('daifugo_temp_left') === '1';
      if (lastRoom && lastName && !tempLeft) {
        s.emit('reconnectRoom', { roomId: lastRoom, playerToken: playerTokenRef.current, playerName: lastName });
      }
    });

    s.on('disconnect', () => setConnected(false));

    s.on('joinedSuccess', ({ roomId, playerId }: { roomId: string; playerId: string }) => {
      setMyPlayerId(playerId);
      localStorage.setItem('daifugo_last_room', roomId);
      localStorage.removeItem('daifugo_temp_left');
      setIsTempLeft(false);
      setConfirmAction(null);
      setSavedSession((prev) => ({ roomId, playerName: prev?.playerName || localStorage.getItem('daifugo_player_name') || '' }));
    });

    s.on('reconnectFailed', () => {
      localStorage.removeItem('daifugo_last_room');
      localStorage.removeItem('daifugo_temp_left');
      setIsTempLeft(false);
      setSavedSession(null);
    });

    s.on('leftRoom', ({ roomId, temporary, fromLobby }: { roomId: string; temporary: boolean; fromLobby?: boolean }) => {
      setRoom(null);
      setMyPlayerId('');
      setSelectedIds([]);
      setConfirmAction(null);
      if (temporary) {
        localStorage.setItem('daifugo_temp_left', '1');
        setIsTempLeft(true);
        setSavedSession({
          roomId,
          playerName: localStorage.getItem('daifugo_player_name') || playerName || 'プレイヤー',
        });
        showToast('一時退出しました（CPU代行中）。再接続ボタンで戻れます。');
      } else {
        localStorage.removeItem('daifugo_last_room');
        localStorage.removeItem('daifugo_temp_left');
        setIsTempLeft(false);
        setSavedSession(null);
        showToast(fromLobby ? 'ロビーから退出しました。' : '途中退出しました（試合・部屋から削除されました）。');
      }
    });

    s.on('lobbyClosed', ({ message }: { roomId: string; message?: string }) => {
      setRoom(null);
      setMyPlayerId('');
      setSelectedIds([]);
      setConfirmAction(null);
      localStorage.removeItem('daifugo_last_room');
      localStorage.removeItem('daifugo_temp_left');
      setIsTempLeft(false);
      setSavedSession(null);
      showToast(message || 'ホストによりロビーが終了（解散）されました。');
    });

    s.on('roomState', (nextRoom: RoomState) => {
      setRoom(nextRoom);
      setSelectedIds((prev) => {
        const currentMe = nextRoom.players.find((p) => p.token === playerTokenRef.current);
        if (!currentMe) return [];
        const handSet = new Set(currentMe.hand.map((c) => c.id));
        return prev.filter((id) => handSet.has(id));
      });
    });

    s.on('errorMessage', showToast);

    s.on('kickedFromLobby', () => {
      setRoom(null);
      setMyPlayerId('');
      setSelectedIds([]);
      setConfirmAction(null);
      localStorage.removeItem('daifugo_last_room');
      localStorage.removeItem('daifugo_temp_left');
      setIsTempLeft(false);
      setSavedSession(null);
      showToast('ホストによりルームから退出しました。');
    });

    s.on('kickedToCpu', () => showToast('ホストによりCPU操作に交代されました。「手動操作に戻す」または再接続で戻れます。'));

    setSocket(s);
    return () => { s.disconnect(); };
  }, []);

  useEffect(() => {
    if (!room || room.status !== 'playing') return;
    const interval = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(interval);
  }, [room?.status]);

  useEffect(() => {
    if (!confirmAction) return;
    const t = setTimeout(() => setConfirmAction(null), 4000);
    return () => clearTimeout(t);
  }, [confirmAction]);

  const me = useMemo(
    () => room?.players.find((p) => p.id === myPlayerId || p.token === playerTokenRef.current) || null,
    [room, myPlayerId]
  );
  const isHost = Boolean(room && me && room.hostId === me.id);

  const handleCreateRoom = () => {
    if (!socket) return;
    const name = playerName.trim() || 'プレイヤー1';
    const rId = roomIdInput.trim().toUpperCase() || 'ROOM1';
    localStorage.setItem('daifugo_player_name', name);
    localStorage.setItem('daifugo_last_room', rId);
    localStorage.removeItem('daifugo_temp_left');
    setIsTempLeft(false);
    socket.emit('createRoom', { roomId: rId, playerName: name, playerToken: playerTokenRef.current });
  };

  const handleJoinRoom = (overrideRoomId?: string, overrideName?: string) => {
    if (!socket) return;
    const name = (overrideName ?? playerName).trim() || 'プレイヤー';
    const rId = (overrideRoomId ?? roomIdInput).trim().toUpperCase() || 'ROOM1';
    localStorage.setItem('daifugo_player_name', name);
    localStorage.setItem('daifugo_last_room', rId);
    localStorage.removeItem('daifugo_temp_left');
    setIsTempLeft(false);
    socket.emit('joinRoom', { roomId: rId, playerName: name, playerToken: playerTokenRef.current });
  };

  const handleClearSavedSession = () => {
    localStorage.removeItem('daifugo_last_room');
    localStorage.removeItem('daifugo_temp_left');
    setIsTempLeft(false);
    setSavedSession(null);
  };

  const toggleCardSelect = (cardId: string) => {
    setSelectedIds((prev) => (prev.includes(cardId) ? prev.filter((id) => id !== cardId) : [...prev, cardId]));
  };

  const renderCard = (card: Card, selectable: boolean, compact = false) => {
    const selected = selectedIds.includes(card.id);
    const red = isRedSuit(card.suit);
    return (
      <button
        key={card.id}
        type="button"
        disabled={!selectable}
        onClick={() => selectable && toggleCardSelect(card.id)}
        className={`relative select-none rounded-xl border-2 font-bold transition-all duration-150 flex flex-col justify-between p-1.5 shadow-sm ${
          compact ? 'w-12 h-16 sm:w-14 sm:h-20 text-xs sm:text-sm' : 'w-14 h-20 sm:w-16 sm:h-24 text-sm sm:text-base shrink-0'
        } ${selected ? '-translate-y-2.5 border-amber-400 bg-amber-50 ring-2 ring-amber-400 shadow-lg' : 'border-slate-300 bg-white hover:border-emerald-400'}
        ${card.isJoker ? 'text-purple-700 bg-gradient-to-br from-purple-50 to-amber-50' : red ? 'text-rose-600' : 'text-slate-900'}
        ${!selectable ? 'cursor-default' : 'cursor-pointer active:scale-95'}`}
      >
        <div className="leading-none text-left">
          <div>{card.isJoker ? 'JK' : getRankText(card.rank)}</div>
          <div className="text-[11px] sm:text-xs">{getSuitSymbol(card.suit)}</div>
        </div>
        <div className="text-center text-base sm:text-xl leading-none">
          {card.isJoker ? '🃏' : getSuitSymbol(card.suit)}
        </div>
      </button>
    );
  };

  const renderExitButtons = () => (
    <div className="flex flex-wrap items-center gap-1.5">
      {confirmAction === 'tempLeave' ? (
        <button
          type="button"
          onClick={() => socket?.emit('tempLeaveRoom', { roomId: room!.roomId })}
          className="px-2.5 py-1.5 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 text-xs font-extrabold animate-pulse"
        >
          CPU代行にして退出
        </button>
      ) : (
        <button
          type="button"
          onClick={() => setConfirmAction('tempLeave')}
          className="px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-amber-900/70 border border-slate-700 text-amber-300 text-xs font-bold transition"
        >
          一時退出
        </button>
      )}

      {confirmAction === 'leave' ? (
        <button
          type="button"
          onClick={() => socket?.emit('leaveRoom', { roomId: room!.roomId })}
          className="px-2.5 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-500 text-white text-xs font-extrabold animate-pulse"
        >
          本当に削除して退出
        </button>
      ) : (
        <button
          type="button"
          onClick={() => setConfirmAction('leave')}
          className="px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-rose-900/70 border border-slate-700 text-rose-300 text-xs font-bold transition"
        >
          途中退出
        </button>
      )}
    </div>
  );

  // ================= トップ画面 =================
  if (!room || !me) {
    return (
      <div className="min-h-screen bg-gradient-to-b from-emerald-950 via-emerald-900 to-slate-950 text-white flex flex-col items-center justify-center p-4">
        {toast && <div className="fixed top-4 left-1/2 -translate-x-1/2 z-50 bg-rose-600 text-white px-4 py-2.5 rounded-xl shadow-xl text-sm font-bold">{toast}</div>}
        <div className="w-full max-w-md bg-slate-900/90 border border-emerald-700/50 rounded-2xl p-6 shadow-2xl space-y-5">
          <div className="text-center space-y-1">
            <div className="text-3xl font-extrabold tracking-wider text-emerald-300">♠ オンライン大富豪 ♦</div>
            <p className="text-xs text-slate-400">サーバー接続: {connected ? '🟢 オンライン' : '🔴 接続中...'}</p>
          </div>
          {savedSession && (
            <div className="bg-amber-950/70 border border-amber-500/60 rounded-xl p-3.5 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <div className="text-xs text-amber-200 font-semibold">
                  {isTempLeft ? '⏸ 一時退出中の部屋' : '前回の部屋'}（{savedSession.roomId} / {savedSession.playerName}）が残っています
                </div>
                <button type="button" onClick={handleClearSavedSession} className="text-[10px] text-slate-400 hover:text-white underline shrink-0">
                  履歴を消す
                </button>
              </div>
              <button
                type="button"
                onClick={() => handleJoinRoom(savedSession.roomId, savedSession.playerName)}
                className="w-full py-2.5 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 font-bold text-sm transition"
              >
                🔄 再接続してプレイヤー操作に戻る
              </button>
            </div>
          )}
          <div className="space-y-3">
            <div>
              <label className="block text-xs font-semibold text-slate-300 mb-1">プレイヤー名</label>
              <input
                type="text"
                value={playerName}
                onChange={(e) => setPlayerName(e.target.value)}
                placeholder="例: たろう"
                className="w-full px-3.5 py-2.5 rounded-xl bg-slate-800 border border-slate-600 text-white focus:outline-none focus:border-emerald-400"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-300 mb-1">ルームID（合言葉）</label>
              <input
                type="text"
                value={roomIdInput}
                onChange={(e) => setRoomIdInput(e.target.value.toUpperCase())}
                placeholder="ROOM1"
                className="w-full px-3.5 py-2.5 rounded-xl bg-slate-800 border border-slate-600 text-white uppercase focus:outline-none focus:border-emerald-400"
              />
            </div>
          </div>
          <div className="grid grid-cols-2 gap-3 pt-1">
            <button type="button" disabled={!connected} onClick={handleCreateRoom} className="py-3 rounded-xl bg-emerald-500 hover:bg-emerald-400 disabled:opacity-50 text-slate-950 font-extrabold text-sm shadow-lg transition">部屋を作る</button>
            <button type="button" disabled={!connected} onClick={() => handleJoinRoom()} className="py-3 rounded-xl bg-sky-500 hover:bg-sky-400 disabled:opacity-50 text-slate-950 font-extrabold text-sm shadow-lg transition">部屋に入る</button>
          </div>
        </div>
      </div>
    );
  }

  // ================= ロビー画面 =================
  if (room.status === 'waiting') {
    const maxPlayers = 54 * room.deckCount;
    return (
      <div className="min-h-screen bg-slate-950 text-white p-3 sm:p-6">
        {toast && <div className="fixed top-4 left-1/2 -translate-x-1/2 z-50 bg-rose-600 text-white px-4 py-2.5 rounded-xl shadow-xl text-sm font-bold">{toast}</div>}
        <div className="max-w-5xl mx-auto space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3 bg-slate-900 border border-slate-800 rounded-2xl p-4">
            <div>
              <div className="text-xs text-slate-400">ルームID</div>
              <div className="text-2xl font-black text-emerald-400 tracking-widest">{room.roomId}</div>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {confirmAction === 'leaveLobby' ? (
                <button
                  type="button"
                  onClick={() => socket?.emit('leaveRoom', { roomId: room.roomId })}
                  className="px-3 py-2 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 font-extrabold text-xs animate-pulse"
                >
                  本当に退出する
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => setConfirmAction('leaveLobby')}
                  className="px-3 py-2 rounded-xl bg-slate-800 hover:bg-amber-900/70 border border-slate-700 text-amber-300 font-bold text-xs transition"
                >
                  ロビーから退出
                </button>
              )}

              {isHost && (
                confirmAction === 'closeLobby' ? (
                  <button
                    type="button"
                    onClick={() => socket?.emit('closeLobby', { roomId: room.roomId })}
                    className="px-3 py-2 rounded-xl bg-rose-600 hover:bg-rose-500 text-white font-extrabold text-xs animate-pulse"
                  >
                    全員解散して終了
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => setConfirmAction('closeLobby')}
                    className="px-3 py-2 rounded-xl bg-slate-800 hover:bg-rose-900/70 border border-slate-700 text-rose-300 font-bold text-xs transition"
                  >
                    ロビーを終了
                  </button>
                )
              )}

              {isHost && (
                <button
                  type="button"
                  disabled={room.players.length < 2}
                  onClick={() => socket?.emit('startGame', { roomId: room.roomId })}
                  className="px-5 py-2.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 disabled:opacity-40 text-slate-950 font-extrabold text-sm shadow-lg transition"
                >
                  ゲーム開始（{room.players.length}人）
                </button>
              )}
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <div className="bg-slate-900 border border-slate-800 rounded-2xl p-4 space-y-4">
              <div className="flex items-center justify-between">
                <h2 className="font-bold text-base text-emerald-300">参加プレイヤー（{room.players.length} / {maxPlayers}人）</h2>
                {isHost && (
                  <button type="button" onClick={() => socket?.emit('addCpu', { roomId: room.roomId })} className="px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-xs font-bold">+ CPU追加</button>
                )}
              </div>
              <div className="flex items-center justify-between bg-slate-800/80 border border-slate-700 rounded-xl px-3.5 py-2.5">
                <div>
                  <div className="text-sm font-bold text-amber-300">使用デッキ数</div>
                  <div className="text-[11px] text-slate-400">現在: {room.deckCount}デッキ（合計 {54 * room.deckCount}枚）</div>
                </div>
                {isHost ? (
                  <div className="flex items-center gap-2">
                    <button type="button" disabled={room.deckCount <= 1} onClick={() => socket?.emit('updateDeckCount', { roomId: room.roomId, deckCount: room.deckCount - 1 })} className="w-8 h-8 rounded-lg bg-slate-700 hover:bg-slate-600 disabled:opacity-40 font-bold">-</button>
                    <span className="w-8 text-center font-extrabold text-base">{room.deckCount}</span>
                    <button type="button" disabled={room.deckCount >= 5} onClick={() => socket?.emit('updateDeckCount', { roomId: room.roomId, deckCount: room.deckCount + 1 })} className="w-8 h-8 rounded-lg bg-slate-700 hover:bg-slate-600 disabled:opacity-40 font-bold">+</button>
                  </div>
                ) : (<span className="font-bold text-sm text-slate-300">{room.deckCount}デッキ</span>)}
              </div>
              <div className="space-y-2 max-h-80 overflow-y-auto">
                {room.players.map((p) => (
                  <div key={p.id} className="flex items-center justify-between bg-slate-800/60 border border-slate-700/70 rounded-xl px-3 py-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-bold text-sm">{p.name}</span>
                      {p.id === room.hostId && <span className="text-[10px] px-2 py-0.5 rounded bg-amber-500/20 text-amber-300 border border-amber-500/40 font-bold">HOST</span>}
                      {p.isBotSeat && <span className="text-[10px] px-2 py-0.5 rounded bg-indigo-500/20 text-indigo-300 font-bold">CPU</span>}
                      {!p.isBotSeat && p.isCpu && p.connected && <span className="text-[10px] px-2 py-0.5 rounded bg-purple-500/20 text-purple-300 font-bold">CPUモード</span>}
                      {!p.isBotSeat && p.isCpu && !p.connected && <span className="text-[10px] px-2 py-0.5 rounded bg-amber-500/20 text-amber-300 font-bold">一時退出(CPU)</span>}
                      {!p.isBotSeat && !p.isCpu && !p.connected && <span className="text-[10px] px-2 py-0.5 rounded bg-rose-500/20 text-rose-300 font-bold">切断中</span>}
                      {p.isSpectator && <span className="text-[10px] px-2 py-0.5 rounded bg-sky-500/20 text-sky-300 font-bold">観戦中</span>}
                    </div>
                    {isHost && p.id !== room.hostId && (
                      <button type="button" onClick={() => socket?.emit('kickPlayer', { roomId: room.roomId, targetPlayerId: p.id })} className="text-xs px-2.5 py-1 rounded bg-rose-600/80 hover:bg-rose-500 font-bold">{p.isBotSeat ? '削除' : '追放'}</button>
                    )}
                  </div>
                ))}
              </div>
            </div>

            <div className="bg-slate-900 border border-slate-800 rounded-2xl p-4 space-y-3">
              <h2 className="font-bold text-base text-emerald-300">ローカルルール設定（12種）</h2>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                {RULE_LABELS.map(({ key, label, desc }) => {
                  const enabled = room.rules[key];
                  return (
                    <button
                      key={key}
                      type="button"
                      disabled={!isHost}
                      onClick={() => isHost && socket?.emit('updateRules', { roomId: room.roomId, rules: { ...room.rules, [key]: !enabled } })}
                      className={`flex items-center justify-between p-2.5 rounded-xl border text-left transition ${enabled ? 'bg-emerald-950/70 border-emerald-500/60 text-white' : 'bg-slate-800/40 border-slate-700/60 text-slate-400'} ${!isHost ? 'cursor-default' : 'cursor-pointer'}`}
                    >
                      <div>
                        <div className="text-xs font-bold">{label}</div>
                        <div className="text-[10px] opacity-75">{desc}</div>
                      </div>
                      <span className={`text-[10px] font-extrabold px-2 py-0.5 rounded ${enabled ? 'bg-emerald-500 text-slate-950' : 'bg-slate-700 text-slate-300'}`}>{enabled ? 'ON' : 'OFF'}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
        </div>
      </div>
    );
  }

  // ================= 結果画面 =================
  if (room.status === 'finished') {
    const ranked = [...room.players].filter((p) => !p.isSpectator).sort((a, b) => (a.finishOrder ?? 99) - (b.finishOrder ?? 99));
    return (
      <div className="min-h-screen bg-slate-950 text-white p-4 flex items-center justify-center">
        <div className="w-full max-w-lg bg-slate-900 border border-slate-800 rounded-2xl p-6 space-y-5 shadow-2xl">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-xl sm:text-2xl font-black text-amber-300">第{room.gameCount}ゲーム 結果発表</h2>
            {renderExitButtons()}
          </div>
          <div className="space-y-2">
            {ranked.map((p) => (
              <div key={p.id} className="flex items-center justify-between bg-slate-800/80 border border-slate-700 rounded-xl px-4 py-3">
                <div className="flex items-center gap-3">
                  <span className="text-lg font-black text-emerald-400 w-8">{p.finishOrder}位</span>
                  <div>
                    <div className="font-bold text-sm">{p.name}</div>
                    <div className="text-xs text-amber-300">{p.rank}</div>
                  </div>
                </div>
                <div className="text-right">
                  <div className="text-xs text-slate-400">累計スコア</div>
                  <div className="font-black text-base text-white">{p.score} pt</div>
                </div>
              </div>
            ))}
          </div>
          {isHost ? (
            <div className="grid grid-cols-2 gap-3">
              <button
                type="button"
                disabled={room.players.length < 2}
                onClick={() => socket?.emit('startGame', { roomId: room.roomId })}
                className="py-3 rounded-xl bg-emerald-500 hover:bg-emerald-400 disabled:opacity-40 text-slate-950 font-extrabold text-sm"
              >
                次のゲームへ進む
              </button>
              <button type="button" onClick={() => socket?.emit('returnToLobby', { roomId: room.roomId })} className="py-3 rounded-xl bg-slate-700 hover:bg-slate-600 text-white font-bold text-sm">
                ロビーに戻る
              </button>
            </div>
          ) : (
            <p className="text-center text-xs text-slate-400">ホストの操作を待っています...</p>
          )}
        </div>
      </div>
    );
  }

  // ================= 対戦画面 =================
  const currentTurnPlayer = room.players[room.currentTurnIndex];
  const myPendingExchange = room.pendingExchanges.find((e) => e.fromPlayerId === me.id) || null;
  const isMyPendingAction = room.pendingAction?.playerId === me.id;
  const remainingQueueCount = room.pendingActionQueue ? room.pendingActionQueue.length : 0;
  const isMyTurn =
    room.pendingExchanges.length === 0 &&
    !room.pendingAction &&
    currentTurnPlayer?.id === me.id &&
    me.finishOrder === null &&
    !me.isSpectator &&
    !me.isCpu;
  const activeActor =
    room.pendingExchanges.length > 0
      ? room.players.find((p) => p.id === room.pendingExchanges[0].fromPlayerId)
      : room.pendingAction
      ? room.players.find((p) => p.id === room.pendingAction?.playerId)
      : currentTurnPlayer;
  const elapsedSec = Math.max(0, Math.floor((nowMs - room.turnStartedAt) / 1000));
  const canHostForcePass = Boolean(isHost && activeActor && !activeActor.isCpu && elapsedSec >= 15);
  const isMeCpuMode = me.isCpu && !me.isBotSeat;

  return (
    <div className="min-h-screen bg-gradient-to-b from-emerald-950 via-slate-950 to-slate-950 text-white flex flex-col justify-between p-2 sm:p-4">
      {toast && <div className="fixed top-4 left-1/2 -translate-x-1/2 z-50 bg-rose-600 text-white px-4 py-2.5 rounded-xl shadow-xl text-sm font-bold">{toast}</div>}

      {/* カード受け取り時のポップアップ通知 */}
      {me.receivedCards && (
        <div className="fixed inset-0 z-50 bg-slate-950/75 backdrop-blur flex items-center justify-center p-4">
          <div className="bg-slate-900 border-2 border-amber-500 rounded-2xl p-6 text-center shadow-[0_0_40px_rgba(245,158,11,0.3)] max-w-sm w-full">
            <h2 className="text-xl font-black text-amber-400 mb-2">{me.receivedCards.reason === '7pass' ? '🎁 カードが届きました！' : '🔄 カード交換'}</h2>
            <p className="text-sm text-slate-200 font-bold mb-5">
              <span className="text-emerald-400 text-base">{me.receivedCards.fromName}</span> から {me.receivedCards.ids.length}枚 のカードを受け取りました。
            </p>
            <div className="flex flex-wrap justify-center gap-2 mb-6">
              {me.hand.filter((c) => me.receivedCards!.ids.includes(c.id)).map((c) => renderCard(c, false, false))}
            </div>
            <button
              type="button"
              onClick={() => socket?.emit('clearReceived', { roomId: room.roomId })}
              className="w-full py-3.5 rounded-xl bg-gradient-to-r from-amber-500 to-orange-500 hover:from-amber-400 hover:to-orange-400 text-slate-950 font-extrabold text-base shadow-lg transition"
            >
              確認して閉じる
            </button>
          </div>
        </div>
      )}

      {/* 観戦モード（途中参加）オーバーレイ */}
      {me.isSpectator && room.status === 'playing' && (
        <div className="fixed inset-0 z-40 bg-slate-950/60 backdrop-blur-sm flex flex-col items-center justify-center p-4">
          <div className="bg-slate-900/95 border-2 border-emerald-500 rounded-2xl p-6 text-center shadow-2xl max-w-sm w-full space-y-4">
            <h2 className="text-xl font-bold text-emerald-400">👀 観戦モード（待機中）</h2>
            <p className="text-sm text-slate-200 font-semibold leading-relaxed">
              現在ゲームが進行中のため、一時待機しています。<br /><br />
              進行中のゲームが終了し、次のゲームが始まると自動的に参加できます。
            </p>
            <div className="flex justify-center pt-1">
              <button type="button" onClick={() => socket?.emit('leaveRoom', { roomId: room.roomId })} className="px-4 py-2 rounded-lg bg-rose-700 hover:bg-rose-600 text-white text-xs font-bold">
                部屋から退出する
              </button>
            </div>
          </div>
        </div>
      )}

      <div className="space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2 bg-slate-900/90 border border-slate-800 rounded-xl px-3 py-2">
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <span className="font-black text-emerald-400">ROOM: {room.roomId}</span>
            <span className="text-slate-400">第{room.gameCount}戦</span>
            {room.isRevolution && <span className="px-2 py-0.5 rounded bg-rose-600 text-white font-bold">革命中</span>}
            {room.isElevenBack && <span className="px-2 py-0.5 rounded bg-amber-500 text-slate-950 font-bold">11バック</span>}
            {room.suitLock && <span className="px-2 py-0.5 rounded bg-sky-600 text-white font-bold">しばり: {room.suitLock.map(getSuitSymbol).join('')}</span>}
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            {!me.isSpectator && me.finishOrder === null && (
              <button
                type="button"
                onClick={() => socket?.emit('toggleCpuMode', { roomId: room.roomId })}
                className={`px-2.5 py-1.5 rounded-lg border text-xs font-bold transition ${
                  isMeCpuMode
                    ? 'bg-purple-600 hover:bg-purple-500 border-purple-400 text-white'
                    : 'bg-slate-800 hover:bg-purple-900/70 border-slate-700 text-purple-300'
                }`}
              >
                {isMeCpuMode ? '🤖 CPUモード: ON' : '🤖 CPUモード: OFF'}
              </button>
            )}

            {renderExitButtons()}

            {isHost && (
              confirmAction === 'endMatch' ? (
                <button
                  type="button"
                  onClick={() => { setConfirmAction(null); socket?.emit('endGameMidMatch', { roomId: room.roomId }); }}
                  className="px-2.5 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-500 text-white text-xs font-extrabold animate-pulse"
                >
                  本当に終了→ロビー
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => setConfirmAction('endMatch')}
                  className="px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-rose-900/80 border border-slate-700 text-rose-300 text-xs font-bold transition"
                >
                  試合を途中終了
                </button>
              )
            )}
          </div>
        </div>

        <div className="flex gap-2 overflow-x-auto pb-1">
          {room.players.map((p, idx) => {
            const isCurrent = idx === room.currentTurnIndex && p.finishOrder === null && !p.isSpectator;
            return (
              <div key={p.id} className={`shrink-0 rounded-xl border px-3 py-2 text-xs min-w-[120px] ${isCurrent ? 'bg-emerald-900/70 border-emerald-400 ring-1 ring-emerald-400' : 'bg-slate-900/80 border-slate-800'}`}>
                <div className="flex items-center justify-between gap-1">
                  <span className={`font-bold truncate max-w-[90px] ${p.isSpectator ? 'text-slate-500' : ''}`}>{p.name}</span>
                  {isHost && p.id !== room.hostId && !p.isCpu && !p.isSpectator && (
                    <button type="button" title="CPU操作に交代" onClick={() => socket?.emit('kickPlayer', { roomId: room.roomId, targetPlayerId: p.id })} className="px-1.5 py-0.5 rounded bg-rose-700/80 hover:bg-rose-600 text-[10px] font-bold">
                      CPU交代
                    </button>
                  )}
                </div>
                <div className="mt-1 flex items-center justify-between gap-1 text-[11px] text-slate-300">
                  <span>{p.isSpectator ? '👀 観戦中' : p.finishOrder !== null ? `🏆 ${p.finishOrder}位` : `残り ${p.hand.length}枚`}</span>
                  {!p.isBotSeat && p.isCpu && p.connected && <span className="text-purple-300 font-bold text-[10px]">自動</span>}
                  {!p.isBotSeat && p.isCpu && !p.connected && <span className="text-amber-300 font-bold text-[10px]">一時退出</span>}
                  {!p.isBotSeat && !p.connected && !p.isCpu && <span className="text-rose-400 font-bold text-[10px]">切断中</span>}
                </div>
              </div>
            );
          })}
        </div>
      </div>

      <div className="my-2 flex-1 flex flex-col items-center justify-center gap-3">
        <div className="flex flex-wrap items-center justify-center gap-2 bg-slate-900/90 border border-slate-700 rounded-full px-4 py-1.5 text-xs">
          {activeActor && !activeActor.isSpectator ? (
            <>
              <span>手番: <strong className="text-emerald-300">{activeActor.name}</strong></span>
              <span className="text-slate-400">（経過: {elapsedSec}秒）</span>
              {canHostForcePass && (
                <button type="button" onClick={() => socket?.emit('forcePass', { roomId: room.roomId })} className="ml-1 px-3 py-1 rounded-full bg-amber-500 hover:bg-amber-400 text-slate-950 font-extrabold text-xs shadow animate-bounce">
                  強制パス（15秒経過）
                </button>
              )}
            </>
          ) : (<span>進行中...</span>)}
        </div>
        <div className="min-h-[115px] w-full max-w-md rounded-2xl bg-emerald-900/30 border border-emerald-700/40 flex flex-col items-center justify-center p-3">
          {room.tableCards.length === 0 ? (
            <span className="text-xs text-emerald-300/60 font-semibold">場にカードはありません</span>
          ) : (
            <div className="flex flex-wrap items-center justify-center gap-2">{room.tableCards.map((c) => renderCard(c, false, true))}</div>
          )}
        </div>
        <div className="w-full max-w-lg bg-slate-900/70 border border-slate-800 rounded-xl px-3 py-2 text-[11px] text-slate-300 max-h-20 overflow-y-auto space-y-0.5">
          {room.logs.slice(-4).map((l, i) => <div key={i}>{l}</div>)}
        </div>
      </div>

      <div className="bg-slate-900/95 border border-slate-800 rounded-2xl p-3 space-y-2.5 relative z-10">
        {isMeCpuMode && (
          <div className="bg-purple-950/80 border border-purple-500 rounded-xl p-2.5 flex items-center justify-between gap-2">
            <span className="text-xs text-purple-200 font-bold">🤖 現在CPUモードで自動操作中です</span>
            <button
              type="button"
              onClick={() => socket?.emit('toggleCpuMode', { roomId: room.roomId })}
              className="px-3 py-1.5 rounded-lg bg-purple-400 hover:bg-purple-300 text-slate-950 font-extrabold text-xs"
            >
              手動操作に戻す
            </button>
          </div>
        )}
        {myPendingExchange && !isMeCpuMode && (
          <div className="bg-amber-500/20 border border-amber-400 rounded-xl px-3 py-2 flex items-center justify-between gap-2">
            <span className="text-xs font-bold text-amber-200">返却するカードを {myPendingExchange.count}枚 選んでください（選択中: {selectedIds.length}枚）</span>
            <button
              type="button"
              disabled={selectedIds.length !== myPendingExchange.count}
              onClick={() => { socket?.emit('resolveExchange', { roomId: room.roomId, cardIds: selectedIds }); setSelectedIds([]); }}
              className="px-4 py-1.5 rounded-lg bg-amber-400 disabled:opacity-40 text-slate-950 font-extrabold text-xs"
            >
              決定
            </button>
          </div>
        )}
        {isMyPendingAction && room.pendingAction && !isMeCpuMode && (
          <div className="bg-amber-500/20 border border-amber-400 rounded-xl px-3 py-2 flex items-center justify-between gap-2">
            <span className="text-xs font-bold text-amber-200">
              {room.pendingAction.type === '7pass' ? '渡すカード' : '捨てるカード'}を {room.pendingAction.count}枚 選んでください（選択中: {selectedIds.length}枚）
              {remainingQueueCount > 0 ? ' ※このあと続けて10捨てあり' : ''}
            </span>
            <button
              type="button"
              disabled={selectedIds.length !== room.pendingAction.count}
              onClick={() => { socket?.emit('resolveAction', { roomId: room.roomId, cardIds: selectedIds }); setSelectedIds([]); }}
              className="px-4 py-1.5 rounded-lg bg-amber-400 disabled:opacity-40 text-slate-950 font-extrabold text-xs"
            >
              決定
            </button>
          </div>
        )}

        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <span className="text-xs font-bold text-slate-300">あなたの手札（{me.hand.length}枚）</span>
            <button
              type="button"
              onClick={() => setHandViewMode((m) => (m === 'grid' ? 'scroll' : 'grid'))}
              className="px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-600 text-[11px] font-bold text-sky-300"
            >
              {handViewMode === 'grid' ? '↔ 1列表示に切替' : '⊞ 全体表示に切替'}
            </button>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={!isMyTurn || selectedIds.length === 0}
              onClick={() => { socket?.emit('playCards', { roomId: room.roomId, cardIds: selectedIds }); setSelectedIds([]); }}
              className="px-4 py-2 rounded-xl bg-emerald-500 hover:bg-emerald-400 disabled:opacity-40 text-slate-950 font-extrabold text-xs sm:text-sm shadow"
            >
              カードを出す
            </button>
            <button
              type="button"
              disabled={!isMyTurn}
              onClick={() => { setSelectedIds([]); socket?.emit('passTurn', { roomId: room.roomId }); }}
              className="px-4 py-2 rounded-xl bg-slate-700 hover:bg-slate-600 disabled:opacity-40 text-white font-bold text-xs sm:text-sm"
            >
              パス
            </button>
          </div>
        </div>

        {me.finishOrder !== null ? (
          <div className="py-6 text-center text-sm font-bold text-amber-300">🎉 {me.finishOrder}位であがりました！他のプレイヤーの終了を待っています...</div>
        ) : handViewMode === 'grid' ? (
          <div className="flex flex-wrap justify-center gap-1.5 sm:gap-2 pt-2 max-h-60 overflow-y-auto">
            {me.hand.map((card) => renderCard(card, Boolean((isMyTurn || isMyPendingAction || myPendingExchange) && !isMeCpuMode), true))}
          </div>
        ) : (
          <div className="flex items-center gap-1.5 overflow-x-auto pt-3 pb-1">
            {me.hand.map((card) => renderCard(card, Boolean((isMyTurn || isMyPendingAction || myPendingExchange) && !isMeCpuMode), false))}
          </div>
        )}
      </div>
    </div>
  );
}
