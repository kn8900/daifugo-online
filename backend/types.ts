export type Suit = 'spades' | 'hearts' | 'diamonds' | 'clubs' | 'joker';

export interface Card {
  id: string;
  suit: Suit;
  rank: number; // 3..15 (11=J, 12=Q, 13=K, 14=A, 15=2), 16=Joker
  isJoker: boolean;
}

export type PlayerRank = '大富豪' | '富豪' | '平民' | '貧民' | '大貧民';

export interface Player {
  id: string;
  token: string;
  socketId: string;
  name: string;
  originalName: string;
  isCpu: boolean;
  isBotSeat: boolean;
  connected: boolean;
  hand: Card[];
  finishOrder: number | null;
  rank: PlayerRank | null;
  score: number;
  isFoulFinished: boolean;
}

export interface GameRules {
  revolution: boolean;
  eightCut: boolean;
  staircase: boolean;
  suitLock: boolean;
  elevenBack: boolean;
  spadeThreeReturn: boolean;
  sevenPass: boolean;
  tenDiscard: boolean;
  fiveSkip: boolean;
  foulFinish: boolean;
  miyakoOchi: boolean;
  cardExchange: boolean;
}

export interface PendingAction {
  type: '7pass' | '10discard';
  playerId: string;
  count: number;
  afterEightCut: boolean;
  afterSkipCount: number;
}

export interface PendingExchange {
  fromPlayerId: string;
  toPlayerId: string;
  count: number;
}

export interface RoomState {
  roomId: string;
  hostId: string;
  status: 'waiting' | 'playing' | 'finished';
  players: Player[];
  rules: GameRules;
  deckCount: number;
  gameCount: number;
  currentTurnIndex: number;
  tableCards: Card[];
  lastPlayPlayerId: string | null;
  isRevolution: boolean;
  isElevenBack: boolean;
  suitLock: Suit[] | null;
  pendingAction: PendingAction | null;
  pendingExchanges: PendingExchange[];
  previousDaifugoId: string | null;
  turnStartedAt: number;
  logs: string[];
}
