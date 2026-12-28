export type RoomStatus = "LOBBY" | "ACTIVE" | "FINISHED" | "CANCELLED";

export type LedgerEntryType = "BUY_IN" | "REFUND" | "SETTLEMENT_OUT";

export type SettlementClaimStatus = "PENDING" | "PROCESSING" | "CLAIMED_NOTE" | "MELTING" | "CONFIRMED" | "FAILED";

export type PayoutMethod = "NOTE" | "MELT";

export interface NostrEvent {
  id: string;
  pubkey: string;
  created_at: number;
  kind: number;
  tags: string[][];
  content: string;
  sig: string;
}

export interface UserSession {
  token: string;
  pubkey: string;
  createdAt: number;
  expiresAt: number;
}

export type YahtzeeCategory =
  | "ones"
  | "twos"
  | "threes"
  | "fours"
  | "fives"
  | "sixes"
  | "threeOfAKind"
  | "fourOfAKind"
  | "fullHouse"
  | "smallStraight"
  | "largeStraight"
  | "yahtzee"
  | "chance";

export interface Scorecard {
  categories: Partial<Record<YahtzeeCategory, number>>;
  yahtzeeBonusCount: number;
}

export interface PlayerState {
  pubkey: string;
  displayName: string;
  funded: boolean;
  fundingSource: string | null;
  fundingRef: string | null;
  seatIndex: number;
  score: number;
  scorecard: Scorecard;
  conceded: boolean;
  timeoutStrikes: number;
  joinedAt: number;
}

export interface RollProofEntry {
  nonce: number;
  turnNumber: number;
  actorPubkey: string;
  rollIndex: number;
  dice: number[];
  held: boolean[];
}

export interface TurnActionLog {
  seq: number;
  timestamp: number;
  actorPubkey: string;
  type: "ROOM" | "ROLL" | "SCORE" | "TIMEOUT" | "CONCEDE" | "END" | "SETTLE";
  summary: string;
  pointsDelta?: number;
}

export interface GameState {
  players: PlayerState[];
  currentPlayerIndex: number;
  roundNumber: number;
  turnNumber: number;
  turnStartedAt: number;
  /** Current 5 dice faces (1..6), empty array before first roll of the turn. */
  dice: number[];
  /** Hold flags for each of the 5 dice. */
  held: boolean[];
  /** Number of rolls used this turn (0..3). */
  rollsUsed: number;
  winnerPubkey: string | null;
  endReason: string | null;
  logs: TurnActionLog[];
  nextLogSeq: number;
}

export interface RoomRecord {
  id: string;
  code: string;
  name: string;
  hostPubkey: string;
  status: RoomStatus;
  buyInGrains: bigint;
  maxPlayers: number;
  state: GameState;
  fairness: {
    serverSeed: string;
    serverSeedHash: string;
    clientSeed: string | null;
    nonce: number;
    rolls: RollProofEntry[];
  };
  createdAt: number;
  updatedAt: number;
}

export interface LedgerEntry {
  roomId: string;
  seq: number;
  entryType: LedgerEntryType;
  fromAccount: string;
  toAccount: string;
  amountGrains: bigint;
  memo: string;
  idempotencyKey: string | null;
  createdAt: number;
}

export interface DepositRecord {
  id: string;
  roomId: string;
  pubkey: string;
  method: "QUOTE" | "NOTE";
  quoteId: string | null;
  depositAddress: string | null;
  noteHash: string | null;
  amountGrains: bigint;
  status: "PENDING" | "PAID" | "CREDITED" | "REJECTED";
  errorMessage: string | null;
  createdAt: number;
  updatedAt: number;
}

export interface SettlementRecord {
  id: string;
  roomId: string;
  pubkey: string;
  reason: "GAME_WIN" | "REFUND";
  amountGrains: bigint;
  finalScore: number;
  rank: number;
  payoutMethod: PayoutMethod | null;
  payoutNote: string | null;
  meltAddress: string | null;
  meltQuoteId: string | null;
  meltTxid: string | null;
  meltConfirmations: number;
  status: SettlementClaimStatus;
  errorMessage: string | null;
  createdAt: number;
  updatedAt: number;
}
