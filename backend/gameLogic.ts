import { Card, GameRules, PendingAction, Player, PlayerRank, RoomState, Suit } from './types';

export const DEFAULT_RULES: GameRules = {
  revolution: true,
  eightCut: true,
  staircase: true,
  suitLock: true,
  elevenBack: true,
  spadeThreeReturn: true,
  sevenPass: true,
  tenDiscard: true,
  fiveSkip: true,
  foulFinish: true,
  miyakoOchi: true,
  cardExchange: true,
};

export function createDeck(deckCount: number): Card[] {
  const suits: Suit[] = ['spades', 'hearts', 'diamonds', 'clubs'];
  const cards: Card[] = [];

  for (let d = 0; d < deckCount; d++) {
    for (const suit of suits) {
      for (let rank = 3; rank <= 15; rank++) {
        cards.push({ id: `d${d}-${suit}-${rank}`, suit, rank, isJoker: false });
      }
    }
    cards.push({ id: `d${d}-joker-1`, suit: 'joker', rank: 16, isJoker: true });
    cards.push({ id: `d${d}-joker-2`, suit: 'joker', rank: 16, isJoker: true });
  }

  for (let i = cards.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [cards[i], cards[j]] = [cards[j], cards[i]];
  }
  return cards;
}

export function sortHand(hand: Card[], isReversed = false): Card[] {
  const suitOrder: Record<Suit, number> = { spades: 0, hearts: 1, diamonds: 2, clubs: 3, joker: 4 };
  return [...hand].sort((a, b) => {
    if (a.isJoker && b.isJoker) return 0;
    if (a.isJoker) return 1;
    if (b.isJoker) return -1;
    if (a.rank !== b.rank) return isReversed ? b.rank - a.rank : a.rank - b.rank;
    return suitOrder[a.suit] - suitOrder[b.suit];
  });
}

export function isStrengthReversed(room: RoomState): boolean {
  return room.isRevolution !== room.isElevenBack;
}

export function getRankLabel(rank: number): string {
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

export function formatCards(cards: Card[]): string {
  const suitIcon: Record<Suit, string> = { spades: '♠', hearts: '♥', diamonds: '♦', clubs: '♣', joker: '' };
  return cards.map((c) => (c.isJoker ? 'JOKER' : `${suitIcon[c.suit]}${getRankLabel(c.rank)}`)).join(' ');
}

export function addLog(room: RoomState, message: string): void {
  room.logs.push(message);
  if (room.logs.length > 40) room.logs.shift();
}

interface PlayAnalysis {
  valid: boolean;
  type: 'single' | 'group' | 'staircase';
  baseRank: number;
  length: number;
  suits: Suit[];
  isSpade3Return: boolean;
  virtualRanks: number[];
}

export function analyzeCards(cards: Card[], room: RoomState): PlayAnalysis {
  const invalid: PlayAnalysis = { valid: false, type: 'single', baseRank: 0, length: 0, suits: [], isSpade3Return: false, virtualRanks: [] };
  if (cards.length === 0) return invalid;

  if (
    room.rules.spadeThreeReturn &&
    cards.length === 1 &&
    cards[0].suit === 'spades' &&
    cards[0].rank === 3 &&
    room.tableCards.length === 1 &&
    room.tableCards[0].isJoker
  ) {
    return { valid: true, type: 'single', baseRank: 99, length: 1, suits: ['spades'], isSpade3Return: true, virtualRanks: [3] };
  }

  const nonJokers = cards.filter((c) => !c.isJoker);
  const jokerCount = cards.length - nonJokers.length;

  if (cards.length === 1) {
    const r = cards[0].isJoker ? 16 : cards[0].rank;
    return { valid: true, type: 'single', baseRank: r, length: 1, suits: cards[0].isJoker ? [] : [cards[0].suit], isSpade3Return: false, virtualRanks: [r] };
  }

  if (nonJokers.length === 0) {
    return { valid: true, type: 'group', baseRank: 16, length: cards.length, suits: [], isSpade3Return: false, virtualRanks: Array(cards.length).fill(16) };
  }

  const firstRank = nonJokers[0].rank;
  if (nonJokers.every((c) => c.rank === firstRank)) {
    return { valid: true, type: 'group', baseRank: firstRank, length: cards.length, suits: nonJokers.map((c) => c.suit), isSpade3Return: false, virtualRanks: Array(cards.length).fill(firstRank) };
  }

  if (room.rules.staircase && cards.length >= 3 && nonJokers.length >= 1) {
    const targetSuit = nonJokers[0].suit;
    if (!nonJokers.every((c) => c.suit === targetSuit)) return invalid;
    const sortedRanks = nonJokers.map((c) => c.rank).sort((a, b) => a - b);
    for (let i = 1; i < sortedRanks.length; i++) {
      if (sortedRanks[i] === sortedRanks[i - 1]) return invalid;
    }
    const span = sortedRanks[sortedRanks.length - 1] - sortedRanks[0] + 1;
    const missingGaps = span - sortedRanks.length;
    if (missingGaps <= jokerCount) {
      const remainingJokers = jokerCount - missingGaps;
      const minRank = Math.max(3, sortedRanks[0] - remainingJokers);
      const maxRank = sortedRanks[sortedRanks.length - 1] + (remainingJokers - (sortedRanks[0] - minRank));
      if (maxRank <= 15) {
        return {
          valid: true,
          type: 'staircase',
          baseRank: isStrengthReversed(room) ? maxRank : minRank,
          length: cards.length,
          suits: [targetSuit],
          isSpade3Return: false,
          virtualRanks: Array.from({ length: cards.length }, (_, i) => minRank + i),
        };
      }
    }
  }
  return invalid;
}

export function canPlayCards(cards: Card[], room: RoomState): { valid: boolean; reason?: string; analysis?: PlayAnalysis } {
  const analysis = analyzeCards(cards, room);
  if (!analysis.valid) return { valid: false, reason: '出せないカードの組み合わせです' };
  if (room.tableCards.length === 0) return { valid: true, analysis };
  if (analysis.isSpade3Return) return { valid: true, analysis };

  const tableAnalysis = analyzeCards(room.tableCards, room);
  if (analysis.length !== tableAnalysis.length) return { valid: false, reason: '場の枚数と一致していません' };
  if (analysis.type !== tableAnalysis.type) return { valid: false, reason: '場の出し方（単体/複数/階段）と一致していません' };

  if (room.rules.suitLock && room.suitLock && room.suitLock.length > 0) {
    const nonJokers = cards.filter((c) => !c.isJoker);
    if (nonJokers.length > 0) {
      const requiredSorted = [...room.suitLock].sort();
      const currentSorted = nonJokers.map((c) => c.suit).sort();
      if (requiredSorted.length === currentSorted.length && !requiredSorted.every((s, idx) => s === currentSorted[idx])) {
        return { valid: false, reason: 'スートしばり中です' };
      }
    }
  }

  const reversed = isStrengthReversed(room);
  const currentStrength = analysis.baseRank === 16 ? 16 : reversed ? 18 - analysis.baseRank : analysis.baseRank;
  const tableStrength = tableAnalysis.baseRank === 16 ? 16 : reversed ? 18 - tableAnalysis.baseRank : tableAnalysis.baseRank;

  if (currentStrength <= tableStrength) return { valid: false, reason: '場のカードより強いカードを出してください' };
  return { valid: true, analysis };
}

export function findNextActivePlayerIndex(room: RoomState, fromIndex: number, steps = 1): number {
  const total = room.players.length;
  if (total === 0) return 0;
  let idx = fromIndex;
  let remaining = steps;
  let safety = 0;
  while (remaining > 0 && safety < total * 2) {
    idx = (idx + 1) % total;
    safety++;
    if (room.players[idx].finishOrder === null && !room.players[idx].isSpectator) {
      remaining--;
    }
  }
  return idx;
}

export function assignRankLabel(finishOrder: number, totalPlayers: number): PlayerRank {
  if (totalPlayers === 2) return finishOrder === 1 ? '大富豪' : '大貧民';
  if (totalPlayers === 3) return finishOrder === 1 ? '大富豪' : finishOrder === 2 ? '平民' : '大貧民';
  if (finishOrder === 1) return '大富豪';
  if (finishOrder === 2) return '富豪';
  if (finishOrder === totalPlayers) return '大貧民';
  if (finishOrder === totalPlayers - 1) return '貧民';
  return '平民';
}

export function finalizePlayerRankings(room: RoomState): void {
  const participants = room.players.filter((p) => !p.isSpectator);
  const total = participants.length;
  for (const p of participants) {
    if (p.finishOrder !== null) {
      p.rank = assignRankLabel(p.finishOrder, total);
      p.score += Math.max(1, total - p.finishOrder + 1);
    }
  }
  const topPlayer = participants.find((p) => p.finishOrder === 1);
  if (topPlayer) room.previousDaifugoId = topPlayer.id;
}

export function checkAndHandleGameEnd(room: RoomState): boolean {
  const activePlayers = room.players.filter((p) => p.finishOrder === null && !p.isSpectator);
  if (activePlayers.length <= 1) {
    if (activePlayers.length === 1) {
      const last = activePlayers[0];
      const usedOrders = new Set(room.players.map((p) => p.finishOrder).filter((o): o is number => o !== null));
      let nextOrder = 1;
      while (usedOrders.has(nextOrder)) nextOrder++;
      last.finishOrder = nextOrder;
      last.hand = [];
    }
    finalizePlayerRankings(room);
    room.status = 'finished';
    room.pendingAction = null;
    room.pendingActionQueue = [];
    room.pendingExchanges = [];
    addLog(room, 'ゲーム終了！順位とポイントが確定しました。');
    return true;
  }
  return false;
}

export function handlePlayerFinish(room: RoomState, player: Player, finishingCards: Card[] = [], isSpade3Return = false): void {
  if (player.finishOrder !== null) return;
  const total = room.players.filter((p) => !p.isSpectator).length;
  let isFoul = false;

  if (room.rules.foulFinish && finishingCards.length > 0) {
    const reversed = isStrengthReversed(room);
    isFoul = finishingCards.some(
      (c) => c.isJoker || (reversed ? c.rank === 3 : c.rank === 15) || (room.rules.eightCut && c.rank === 8) || isSpade3Return
    );
  }

  const existingOrders = room.players.map((p) => p.finishOrder).filter((o): o is number => o !== null);

  if (isFoul) {
    let bottomOrder = total;
    while (existingOrders.includes(bottomOrder) && bottomOrder > 1) bottomOrder--;
    player.finishOrder = bottomOrder;
    player.isFoulFinished = true;
    player.hand = [];
    addLog(room, `⚠️ ${player.name} は反則あがりで最下位（${bottomOrder}位）になりました！`);
  } else {
    let topOrder = 1;
    while (existingOrders.includes(topOrder)) topOrder++;
    player.finishOrder = topOrder;
    player.hand = [];
    addLog(room, `🎉 ${player.name} が ${topOrder}位 であがりました！`);

    if (room.rules.miyakoOchi && room.gameCount >= 2 && topOrder === 1 && room.previousDaifugoId && player.id !== room.previousDaifugoId) {
      const prevDaifugo = room.players.find((p) => p.id === room.previousDaifugoId);
      if (prevDaifugo && prevDaifugo.finishOrder === null) {
        const updatedOrders = room.players.map((p) => p.finishOrder).filter((o): o is number => o !== null);
        let miyakoOrder = total;
        while (updatedOrders.includes(miyakoOrder) && miyakoOrder > 1) miyakoOrder--;
        prevDaifugo.finishOrder = miyakoOrder;
        prevDaifugo.isFoulFinished = true;
        prevDaifugo.hand = [];
        addLog(room, `💥 都落ち発生！前ゲーム大富豪の ${prevDaifugo.name} が最下位（${miyakoOrder}位）になりました！`);
      }
    }
  }
}

export function clearTable(room: RoomState): void {
  room.tableCards = [];
  room.suitLock = null;
  room.isElevenBack = false;
}

export function startNewGame(room: RoomState): void {
  room.gameCount += 1;
  room.status = 'playing';
  room.tableCards = [];
  room.lastPlayPlayerId = null;
  room.isRevolution = false;
  room.isElevenBack = false;
  room.suitLock = null;
  room.pendingAction = null;
  room.pendingActionQueue = [];
  room.pendingExchanges = [];
  room.logs = [];

  for (const p of room.players) {
    p.isSpectator = false;
    p.receivedCards = null;
    p.hand = [];
    p.finishOrder = null;
    p.isFoulFinished = false;
  }

  const deck = createDeck(room.deckCount);
  deck.forEach((card, index) => {
    room.players[index % room.players.length].hand.push(card);
  });

  for (const p of room.players) {
    p.hand = sortHand(p.hand, false);
  }

  if (room.rules.cardExchange && room.gameCount >= 2 && room.players.length >= 2) {
    const daifugo = room.players.find((p) => p.rank === '大富豪');
    const daihinmin = room.players.find((p) => p.rank === '大貧民');
    if (daifugo && daihinmin && daihinmin.hand.length >= 2) {
      const sorted = sortHand(daihinmin.hand, false);
      const bestTwo = sorted.slice(-2);
      const bestIds = new Set(bestTwo.map((c) => c.id));
      daihinmin.hand = daihinmin.hand.filter((c) => !bestIds.has(c.id));
      daifugo.hand = sortHand([...daifugo.hand, ...bestTwo], false);
      daifugo.receivedCards = { ids: bestTwo.map((c) => c.id), reason: 'exchange', fromName: daihinmin.name };
      room.pendingExchanges.push({ fromPlayerId: daifugo.id, toPlayerId: daihinmin.id, count: 2 });
      addLog(room, `${daihinmin.name}（大貧民）から ${daifugo.name}（大富豪）へ最強カード2枚が献上されました。`);
    }

    if (room.players.length >= 4) {
      const fugo = room.players.find((p) => p.rank === '富豪');
      const hinmin = room.players.find((p) => p.rank === '貧民');
      if (fugo && hinmin && hinmin.hand.length >= 1) {
        const sorted = sortHand(hinmin.hand, false);
        const bestOne = sorted.slice(-1);
        hinmin.hand = hinmin.hand.filter((c) => c.id !== bestOne[0].id);
        fugo.hand = sortHand([...fugo.hand, ...bestOne], false);
        fugo.receivedCards = { ids: bestOne.map((c) => c.id), reason: 'exchange', fromName: hinmin.name };
        room.pendingExchanges.push({ fromPlayerId: fugo.id, toPlayerId: hinmin.id, count: 1 });
        addLog(room, `${hinmin.name}（貧民）から ${fugo.name}（富豪）へ最強カード1枚が献上されました。`);
      }
    }
  }

  let starterIndex = 0;
  if (room.gameCount === 1) {
    const d3Idx = room.players.findIndex((p) => p.hand.some((c) => c.suit === 'diamonds' && c.rank === 3));
    starterIndex = d3Idx >= 0 ? d3Idx : 0;
  } else {
    const dfIdx = room.players.findIndex((p) => p.rank === '大富豪');
    starterIndex = dfIdx >= 0 ? dfIdx : 0;
  }
  room.currentTurnIndex = starterIndex;
  room.turnStartedAt = Date.now();
  addLog(room, `第${room.gameCount}ゲーム開始！最初は ${room.players[starterIndex].name} の手番です。`);
}

export function resolveCardExchange(room: RoomState, playerId: string, cardIds: string[]): boolean {
  const exIdx = room.pendingExchanges.findIndex((e) => e.fromPlayerId === playerId);
  if (exIdx === -1) return false;
  const ex = room.pendingExchanges[exIdx];
  const fromPlayer = room.players.find((p) => p.id === ex.fromPlayerId);
  const toPlayer = room.players.find((p) => p.id === ex.toPlayerId);
  if (!fromPlayer || !toPlayer) return false;

  const uniqueIds = Array.from(new Set(cardIds)).slice(0, ex.count);
  let chosen = fromPlayer.hand.filter((c) => uniqueIds.includes(c.id));
  if (chosen.length < ex.count) {
    const sorted = sortHand(fromPlayer.hand, isStrengthReversed(room));
    for (const c of sorted) {
      if (chosen.length >= ex.count) break;
      if (!chosen.some((x) => x.id === c.id)) chosen.push(c);
    }
  }
  const chosenIds = new Set(chosen.map((c) => c.id));
  fromPlayer.hand = fromPlayer.hand.filter((c) => !chosenIds.has(c.id));
  toPlayer.hand = sortHand([...toPlayer.hand, ...chosen], isStrengthReversed(room));
  toPlayer.receivedCards = { ids: chosen.map((c) => c.id), reason: 'exchange', fromName: fromPlayer.name };

  room.pendingExchanges.splice(exIdx, 1);
  room.turnStartedAt = Date.now();
  addLog(room, `${fromPlayer.name} が ${toPlayer.name} にカード${chosen.length}枚を返却しました。`);
  return true;
}

export function playCards(room: RoomState, playerId: string, cardIds: string[]): { ok: boolean; error?: string } {
  if (room.status !== 'playing') return { ok: false, error: '試合中ではありません' };
  if (room.pendingExchanges.length > 0) return { ok: false, error: 'カード交換の完了待ちです' };
  if (room.pendingAction) return { ok: false, error: '特殊効果の処理待ちです' };

  const playerIndex = room.players.findIndex((p) => p.id === playerId);
  if (playerIndex === -1 || playerIndex !== room.currentTurnIndex) return { ok: false, error: 'あなたの手番ではありません' };

  const player = room.players[playerIndex];
  const uniqueIds = Array.from(new Set(cardIds));
  const selected = player.hand.filter((c) => uniqueIds.includes(c.id));
  if (selected.length !== uniqueIds.length || selected.length === 0) return { ok: false, error: '選択されたカードがありません' };

  const check = canPlayCards(selected, room);
  if (!check.valid || !check.analysis) return { ok: false, error: check.reason || 'そのカードは出せません' };

  if (room.rules.suitLock && room.tableCards.length > 0 && !check.analysis.isSpade3Return) {
    const prevNonJokers = room.tableCards.filter((c) => !c.isJoker);
    const currNonJokers = selected.filter((c) => !c.isJoker);
    if (prevNonJokers.length > 0 && currNonJokers.length > 0) {
      const prevSuits = prevNonJokers.map((c) => c.suit).sort();
      const currSuits = currNonJokers.map((c) => c.suit).sort();
      if (prevSuits.length === currSuits.length && prevSuits.every((s, i) => s === currSuits[i]) && !room.suitLock) {
        room.suitLock = currSuits;
        addLog(room, '🔒 スートしばり発生！');
      }
    }
  }

  const selectedSet = new Set(selected.map((c) => c.id));
  player.hand = player.hand.filter((c) => !selectedSet.has(c.id));
  room.tableCards = selected;
  room.lastPlayPlayerId = player.id;
  addLog(room, `${player.name} が ${formatCards(selected)} を出しました。`);

  if (room.rules.revolution && selected.length >= 4) {
    room.isRevolution = !room.isRevolution;
    addLog(room, room.isRevolution ? '🔄 革命発生！カードの強さが逆転しました！' : '🔄 革命返し！強さが元に戻りました！');
  }

  const vRanks = check.analysis.virtualRanks;
  if (room.rules.elevenBack && vRanks.includes(11)) {
    room.isElevenBack = !room.isElevenBack;
    addLog(room, '⚡ 11バック発動！場が流れるまで強さが逆転します！');
  }

  const hasEightCut = check.analysis.isSpade3Return || (room.rules.eightCut && vRanks.includes(8));
  const skipCount = room.rules.fiveSkip ? vRanks.filter((r) => r === 5).length : 0;
  const sevenCount = room.rules.sevenPass ? vRanks.filter((r) => r === 7).length : 0;
  const tenCount = room.rules.tenDiscard ? vRanks.filter((r) => r === 10).length : 0;

  if (player.hand.length === 0) {
    handlePlayerFinish(room, player, selected, check.analysis.isSpade3Return);
    if (checkAndHandleGameEnd(room)) return { ok: true };
    if (hasEightCut) {
      clearTable(room);
      addLog(room, check.analysis.isSpade3Return ? '⚔️ スペ3返しで場が流れました！' : '✂️ 8切りで場が流れました！');
      room.currentTurnIndex = findNextActivePlayerIndex(room, playerIndex, 1);
    } else {
      room.currentTurnIndex = findNextActivePlayerIndex(room, playerIndex, 1 + skipCount);
    }
    room.turnStartedAt = Date.now();
    return { ok: true };
  }

  // 7渡しと10捨てをキューに両方積む（階段で両方含まれる場合に対応）
  const activeOthers = room.players.filter((p) => p.finishOrder === null && p.id !== player.id && !p.isSpectator);
  const actionsToQueue: PendingAction[] = [];
  if (sevenCount > 0 && activeOthers.length > 0) {
    actionsToQueue.push({
      type: '7pass',
      playerId: player.id,
      count: sevenCount,
      afterEightCut: hasEightCut,
      afterSkipCount: skipCount,
    });
  }
  if (tenCount > 0) {
    actionsToQueue.push({
      type: '10discard',
      playerId: player.id,
      count: tenCount,
      afterEightCut: hasEightCut,
      afterSkipCount: skipCount,
    });
  }

  if (actionsToQueue.length > 0) {
    const first = actionsToQueue.shift()!;
    first.count = Math.min(first.count, player.hand.length);
    room.pendingAction = first;
    room.pendingActionQueue = actionsToQueue;
    room.turnStartedAt = Date.now();

    const firstLabel = first.type === '7pass' ? '7渡し' : '10捨て';
    const nextHint = actionsToQueue.length > 0 ? '（このあと続けて10捨てあり）' : '';
    addLog(room, `${first.type === '7pass' ? '🎁' : '🗑️'} ${player.name} の${firstLabel}（${first.count}枚選択中）${nextHint}`);
    return { ok: true };
  }

  if (hasEightCut) {
    clearTable(room);
    addLog(room, check.analysis.isSpade3Return ? '⚔️ スペ3返し！続けて手番です。' : '✂️ 8切り！続けて手番です。');
    room.currentTurnIndex = playerIndex;
  } else {
    if (skipCount > 0) addLog(room, `⏭️ 5飛ばしで ${skipCount}人 スキップ！`);
    room.currentTurnIndex = findNextActivePlayerIndex(room, playerIndex, 1 + skipCount);
  }
  room.turnStartedAt = Date.now();
  return { ok: true };
}

export function resolvePendingAction(room: RoomState, playerId: string, cardIds: string[]): { ok: boolean; error?: string } {
  if (!room.pendingAction || room.pendingAction.playerId !== playerId) return { ok: false, error: '現在この操作は実行できません' };
  const action = room.pendingAction;
  const playerIndex = room.players.findIndex((p) => p.id === playerId);
  if (playerIndex === -1) return { ok: false, error: 'プレイヤーが見つかりません' };
  const player = room.players[playerIndex];

  const requiredCount = Math.min(action.count, player.hand.length);
  const uniqueIds = Array.from(new Set(cardIds)).slice(0, requiredCount);
  let chosen = player.hand.filter((c) => uniqueIds.includes(c.id));

  if (chosen.length < requiredCount) {
    const sorted = sortHand(player.hand, isStrengthReversed(room));
    for (const c of sorted) {
      if (chosen.length >= requiredCount) break;
      if (!chosen.some((x) => x.id === c.id)) chosen.push(c);
    }
  }

  const chosenSet = new Set(chosen.map((c) => c.id));
  player.hand = player.hand.filter((c) => !chosenSet.has(c.id));

  if (action.type === '7pass') {
    const nextIdx = findNextActivePlayerIndex(room, playerIndex, 1);
    const receiver = room.players[nextIdx];
    if (receiver && receiver.id !== player.id) {
      receiver.hand = sortHand([...receiver.hand, ...chosen], isStrengthReversed(room));
      receiver.receivedCards = { ids: chosen.map((c) => c.id), reason: '7pass', fromName: player.name };
      addLog(room, `🎁 ${player.name} が ${receiver.name} にカード${chosen.length}枚を渡しました。`);
    }
  } else {
    addLog(room, `🗑️ ${player.name} がカード${chosen.length}枚を捨てました。`);
  }

  room.pendingAction = null;

  // 手札が0枚になったら残りのキューを破棄して上がり処理へ
  if (player.hand.length === 0) {
    room.pendingActionQueue = [];
    handlePlayerFinish(room, player, [], false);
    if (checkAndHandleGameEnd(room)) return { ok: true };
    if (action.afterEightCut) {
      clearTable(room);
      addLog(room, '✂️ 8切りで場が流れました！');
    }
    room.currentTurnIndex = findNextActivePlayerIndex(room, playerIndex, action.afterEightCut ? 1 : 1 + action.afterSkipCount);
    room.turnStartedAt = Date.now();
    return { ok: true };
  }

  // キューに次の特殊効果（例：7渡し後の10捨て）が残っていれば続けて発動
  while (room.pendingActionQueue.length > 0) {
    const next = room.pendingActionQueue.shift()!;
    if (next.type === '7pass') {
      const others = room.players.filter((p) => p.finishOrder === null && p.id !== player.id && !p.isSpectator);
      if (others.length === 0) continue;
    }
    next.count = Math.min(next.count, player.hand.length);
    if (next.count <= 0) continue;
    room.pendingAction = next;
    room.turnStartedAt = Date.now();
    addLog(room, `${next.type === '7pass' ? '🎁' : '🗑️'} 続けて ${player.name} の${next.type === '7pass' ? '7渡し' : '10捨て'}（${next.count}枚選択中）`);
    return { ok: true };
  }

  if (action.afterEightCut) {
    clearTable(room);
    addLog(room, '✂️ 8切り！続けて手番です。');
    room.currentTurnIndex = playerIndex;
  } else {
    if (action.afterSkipCount > 0) addLog(room, `⏭️ 5飛ばしで ${action.afterSkipCount}人 スキップ！`);
    room.currentTurnIndex = findNextActivePlayerIndex(room, playerIndex, 1 + action.afterSkipCount);
  }
  room.turnStartedAt = Date.now();
  return { ok: true };
}

export function passTurn(room: RoomState, playerId: string, isForced = false): { ok: boolean; error?: string } {
  if (room.status !== 'playing') return { ok: false, error: '試合中ではありません' };
  if (room.pendingExchanges.length > 0 || room.pendingAction) return { ok: false, error: '特殊アクション中はパスできません' };

  const playerIndex = room.players.findIndex((p) => p.id === playerId);
  if (playerIndex === -1 || playerIndex !== room.currentTurnIndex) return { ok: false, error: 'あなたの手番ではありません' };

  const player = room.players[playerIndex];
  addLog(room, isForced ? `⏱️ ホストが ${player.name} を強制パスさせました（15秒以上操作なし）` : `${player.name} がパスしました。`);

  const nextIndex = findNextActivePlayerIndex(room, playerIndex, 1);
  const nextPlayer = room.players[nextIndex];

  if (room.tableCards.length > 0 && room.lastPlayPlayerId) {
    const lastPlayerIndex = room.players.findIndex((p) => p.id === room.lastPlayPlayerId);
    const isBackToLastPlayer = nextPlayer && nextPlayer.id === room.lastPlayPlayerId;
    const lastPlayerFinishedAndWrapped =
      lastPlayerIndex !== -1 &&
      room.players[lastPlayerIndex].finishOrder !== null &&
      isIndexBetweenCircular(playerIndex, nextIndex, lastPlayerIndex, room.players.length);

    if (isBackToLastPlayer || lastPlayerFinishedAndWrapped) {
      clearTable(room);
      addLog(room, '🌊 全員パスしたため場が流れました！');
    }
  }

  room.currentTurnIndex = nextIndex;
  room.turnStartedAt = Date.now();
  return { ok: true };
}

export function removePlayerFromRoom(room: RoomState, targetId: string): boolean {
  const playerIdx = room.players.findIndex((p) => p.id === targetId);
  if (playerIdx === -1) return false;
  const target = room.players[playerIdx];

  const wasPlaying = room.status === 'playing';
  const currentTurnPlayerId = room.players[room.currentTurnIndex]?.id;
  const wasCurrentTurn = wasPlaying && !target.isSpectator && target.finishOrder === null && playerIdx === room.currentTurnIndex;
  const hadTargetPendingAction = room.pendingAction?.playerId === targetId;
  const pendingAfterEightCut = room.pendingAction?.afterEightCut ?? false;
  const pendingAfterSkipCount = room.pendingAction?.afterSkipCount ?? 0;

  let nextTurnPlayerId: string | undefined;
  if (wasPlaying && (wasCurrentTurn || hadTargetPendingAction)) {
    const steps = hadTargetPendingAction && !pendingAfterEightCut ? 1 + pendingAfterSkipCount : 1;
    const nextIdx = findNextActivePlayerIndex(room, playerIdx, steps);
    if (nextIdx !== playerIdx) {
      nextTurnPlayerId = room.players[nextIdx]?.id;
    }
  }

  if (hadTargetPendingAction) {
    room.pendingAction = null;
    room.pendingActionQueue = [];
    if (pendingAfterEightCut) {
      clearTable(room);
      addLog(room, '✂️ 8切りで場が流れました！');
    }
  }
  room.pendingActionQueue = room.pendingActionQueue.filter((a) => a.playerId !== targetId);
  room.pendingExchanges = room.pendingExchanges.filter((ex) => ex.fromPlayerId !== targetId && ex.toPlayerId !== targetId);

  if (room.previousDaifugoId === targetId) {
    room.previousDaifugoId = null;
  }

  if (wasPlaying && room.lastPlayPlayerId === targetId) {
    clearTable(room);
    room.lastPlayPlayerId = null;
    addLog(room, '🌊 最後に出したプレイヤーが途中退出したため場が流れました。');
  }

  const wasFinished = target.finishOrder !== null;
  room.players.splice(playerIdx, 1);
  addLog(room, `🚪 ${target.originalName} が途中退出しました（試合から削除）。`);

  if (wasPlaying) {
    // すでに上がっていた人が抜けた場合は残りの順位番号を詰め直す
    if (wasFinished) {
      const finishedPlayers = room.players
        .filter((p) => !p.isSpectator && p.finishOrder !== null)
        .sort((a, b) => (a.finishOrder ?? 99) - (b.finishOrder ?? 99));
      finishedPlayers.forEach((p, i) => {
        p.finishOrder = i + 1;
      });
    }

    const participants = room.players.filter((p) => !p.isSpectator);
    if (participants.length === 0) {
      room.status = 'waiting';
      room.tableCards = [];
      room.lastPlayPlayerId = null;
      room.isRevolution = false;
      room.isElevenBack = false;
      room.suitLock = null;
      room.pendingAction = null;
      room.pendingActionQueue = [];
      room.pendingExchanges = [];
      for (const p of room.players) p.isSpectator = false;
      return true;
    }

    if (checkAndHandleGameEnd(room)) return true;

    const targetTurnId = wasCurrentTurn || hadTargetPendingAction ? nextTurnPlayerId : currentTurnPlayerId;
    let newIdx = room.players.findIndex((p) => p.id === targetTurnId);
    if (newIdx === -1 || room.players[newIdx].finishOrder !== null || room.players[newIdx].isSpectator) {
      newIdx = room.players.findIndex((p) => p.finishOrder === null && !p.isSpectator);
    }
    room.currentTurnIndex = Math.max(0, newIdx);
    if (wasCurrentTurn || hadTargetPendingAction) {
      room.turnStartedAt = Date.now();
    }
  } else if (room.status === 'finished') {
    const finishedPlayers = room.players
      .filter((p) => !p.isSpectator && p.finishOrder !== null)
      .sort((a, b) => (a.finishOrder ?? 99) - (b.finishOrder ?? 99));
    finishedPlayers.forEach((p, i) => {
      p.finishOrder = i + 1;
      p.rank = assignRankLabel(i + 1, finishedPlayers.length);
    });
  }

  return true;
}

function isIndexBetweenCircular(from: number, to: number, target: number, total: number): boolean {
  let curr = from;
  for (let i = 0; i < total; i++) {
    curr = (curr + 1) % total;
    if (curr === target) return true;
    if (curr === to) return false;
  }
  return false;
}

export function chooseCpuCards(room: RoomState, cpu: Player): string[] | null {
  const reversed = isStrengthReversed(room);
  const sorted = sortHand(cpu.hand, reversed);
  if (room.tableCards.length === 0) {
    const weakest = sorted[0];
    if (!weakest) return null;
    if (weakest.isJoker) return [weakest.id];
    return sorted.filter((c) => !c.isJoker && c.rank === weakest.rank).map((c) => c.id);
  }
  const needed = room.tableCards.length;
  if (needed === 1) {
    for (const c of sorted) {
      if (canPlayCards([c], room).valid) return [c.id];
    }
    return null;
  }
  const byRank = new Map<number, Card[]>();
  for (const c of sorted) {
    if (c.isJoker) continue;
    const arr = byRank.get(c.rank) || [];
    arr.push(c);
    byRank.set(c.rank, arr);
  }
  const jokers = sorted.filter((c) => c.isJoker);
  for (const [, group] of byRank) {
    if (group.length >= needed) {
      const candidate = group.slice(0, needed);
      if (canPlayCards(candidate, room).valid) return candidate.map((c) => c.id);
    } else if (group.length + jokers.length >= needed) {
      const candidate = [...group, ...jokers.slice(0, needed - group.length)];
      if (canPlayCards(candidate, room).valid) return candidate.map((c) => c.id);
    }
  }
  return null;
}
