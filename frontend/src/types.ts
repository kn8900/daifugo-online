export type Suit = 'spades' | 'hearts' | 'diamonds' | 'clubs' | 'joker';

export interface Card {
  id: string;
  suit: Suit;
  rank: number;
  isJoker: boolean;
}

export type PlayerRank = '大富豪' | '富豪' | '平民' | '貧民' | '大貧民';

export interface ReceivedCards {
  ids: string[];
  reason: 'exchange' | '7pass';
  fromName: string;
}

export interface Player {
  id: string;
  token: string;
  socketId: string;
  name: string;
  originalName: string;
  isCpu: boolean;
  isBotSeat: boolean;
  connected: boolean;
  isSpectator: boolean;
  receivedCards: ReceivedCards | null;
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
  pendingActionQueue: PendingAction[];
  pendingExchanges: PendingExchange[];
  previousDaifugoId: string | null;
  turnStartedAt: number;
  logs: string[];
}
