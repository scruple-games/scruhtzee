/**
 * Authoritative Yahtzee rules engine for Scruhtzee.
 *
 * Rules:
 *   - 2–6 players, 13 rounds (one turn per open scorecard category).
 *   - Up to 3 rolls per turn; players may toggle hold on any of the 5 dice between rolls.
 *   - Upper section bonus: +35 points when sum(ones..sixes) >= 63.
 *   - Yahtzee bonus: +100 points for each additional 5-of-a-kind rolled after scoring 50
 *     in the Yahtzee category.
 *   - Every roll is derived deterministically from HMAC-SHA256(serverSeed, clientSeed, nonce)
 *     and recorded in `room.fairness.rolls` for post-game browser verification.
 */

import type {
  GameState,
  PlayerState,
  RoomRecord,
  Scorecard,
  TurnActionLog,
  YahtzeeCategory,
} from "../types.ts";
import { computeClientSeed, deriveFairDie } from "./fairness.ts";

export const DICE_COUNT = 5;
export const MAX_ROLLS_PER_TURN = 3;
export const UPPER_BONUS_THRESHOLD = 63;
export const UPPER_BONUS_POINTS = 35;
export const YAHTZEE_BONUS_POINTS = 100;

export const UPPER_CATEGORIES: readonly YahtzeeCategory[] = [
  "ones",
  "twos",
  "threes",
  "fours",
  "fives",
  "sixes",
];

export const LOWER_CATEGORIES: readonly YahtzeeCategory[] = [
  "threeOfAKind",
  "fourOfAKind",
  "fullHouse",
  "smallStraight",
  "largeStraight",
  "yahtzee",
  "chance",
];

export const ALL_CATEGORIES: readonly YahtzeeCategory[] = [
  ...UPPER_CATEGORIES,
  ...LOWER_CATEGORIES,
];

export const CATEGORY_LABELS: Record<YahtzeeCategory, string> = {
  ones: "Ones",
  twos: "Twos",
  threes: "Threes",
  fours: "Fours",
  fives: "Fives",
  sixes: "Sixes",
  threeOfAKind: "3 of a Kind",
  fourOfAKind: "4 of a Kind",
  fullHouse: "Full House",
  smallStraight: "Small Straight",
  largeStraight: "Large Straight",
  yahtzee: "Yahtzee",
  chance: "Chance",
};

export class GameRuleError extends Error {
  status: number;
  constructor(message: string, status = 400) {
    super(message);
    this.name = "GameRuleError";
    this.status = status;
  }
}

export function createEmptyScorecard(): Scorecard {
  return { categories: {}, yahtzeeBonusCount: 0 };
}

export function createInitialGameState(now = Math.floor(Date.now() / 1000)): GameState {
  return {
    players: [],
    currentPlayerIndex: 0,
    roundNumber: 0,
    turnNumber: 0,
    turnStartedAt: now,
    dice: [],
    held: [false, false, false, false, false],
    rollsUsed: 0,
    winnerPubkey: null,
    endReason: null,
    logs: [],
    nextLogSeq: 1,
  };
}

export function pushLog(
  state: GameState,
  entry: Omit<TurnActionLog, "seq" | "timestamp">,
  now = Math.floor(Date.now() / 1000),
): void {
  state.logs.push({
    ...entry,
    seq: state.nextLogSeq++,
    timestamp: now,
  });
  if (state.logs.length > 200) {
    state.logs = state.logs.slice(-200);
  }
}

function diceCounts(dice: readonly number[]): number[] {
  const counts = [0, 0, 0, 0, 0, 0, 0];
  for (const d of dice) {
    if (d >= 1 && d <= 6) counts[d] += 1;
  }
  return counts;
}

export function isYahtzee(dice: readonly number[]): boolean {
  if (dice.length !== DICE_COUNT) return false;
  return dice.every((d) => d === dice[0]);
}

export function scoreCategory(dice: readonly number[], category: YahtzeeCategory): number {
  if (dice.length !== DICE_COUNT) return 0;
  const counts = diceCounts(dice);
  const sum = dice.reduce((a, b) => a + b, 0);
  const values = counts.slice(1);
  const maxCount = Math.max(...values);

  switch (category) {
    case "ones":
      return counts[1] * 1;
    case "twos":
      return counts[2] * 2;
    case "threes":
      return counts[3] * 3;
    case "fours":
      return counts[4] * 4;
    case "fives":
      return counts[5] * 5;
    case "sixes":
      return counts[6] * 6;
    case "threeOfAKind":
      return maxCount >= 3 ? sum : 0;
    case "fourOfAKind":
      return maxCount >= 4 ? sum : 0;
    case "fullHouse": {
      const has3 = values.includes(3);
      const has2 = values.includes(2);
      return has3 && has2 ? 25 : 0;
    }
    case "smallStraight": {
      const mask = [1, 2, 3, 4, 5, 6].map((f) => (counts[f] > 0 ? "1" : "0")).join("");
      return mask.includes("1111") ? 30 : 0;
    }
    case "largeStraight": {
      const mask = [1, 2, 3, 4, 5, 6].map((f) => (counts[f] > 0 ? "1" : "0")).join("");
      return mask === "111110" || mask === "011111" ? 40 : 0;
    }
    case "yahtzee":
      return maxCount === 5 ? 50 : 0;
    case "chance":
      return sum;
  }
}

export function computeScorecardTotals(card: Scorecard): {
  upperSum: number;
  upperBonus: number;
  lowerSum: number;
  yahtzeeBonus: number;
  grandTotal: number;
  filledCount: number;
} {
  let upperSum = 0;
  let lowerSum = 0;
  let filledCount = 0;

  for (const cat of UPPER_CATEGORIES) {
    const val = card.categories[cat];
    if (typeof val === "number") {
      upperSum += val;
      filledCount += 1;
    }
  }
  for (const cat of LOWER_CATEGORIES) {
    const val = card.categories[cat];
    if (typeof val === "number") {
      lowerSum += val;
      filledCount += 1;
    }
  }

  const upperBonus = upperSum >= UPPER_BONUS_THRESHOLD ? UPPER_BONUS_POINTS : 0;
  const yahtzeeBonus = card.yahtzeeBonusCount * YAHTZEE_BONUS_POINTS;
  return {
    upperSum,
    upperBonus,
    lowerSum,
    yahtzeeBonus,
    grandTotal: upperSum + upperBonus + lowerSum + yahtzeeBonus,
    filledCount,
  };
}

function getActivePlayers(state: GameState): PlayerState[] {
  return state.players.filter((p) => !p.conceded);
}

function allActivePlayersDone(state: GameState): boolean {
  const active = getActivePlayers(state);
  if (active.length === 0) return true;
  return active.every((p) => computeScorecardTotals(p.scorecard).filledCount >= ALL_CATEGORIES.length);
}

function advanceTurn(room: RoomRecord, now: number): boolean {
  if (allActivePlayersDone(room.state)) {
    finishGame(room, "All 13 categories scored", now);
    return true;
  }

  const n = room.state.players.length;
  for (let offset = 1; offset <= n; offset++) {
    const nextIdx = (room.state.currentPlayerIndex + offset) % n;
    const candidate = room.state.players[nextIdx];
    if (candidate.conceded) continue;
    if (computeScorecardTotals(candidate.scorecard).filledCount >= ALL_CATEGORIES.length) continue;

    if (nextIdx <= room.state.currentPlayerIndex) {
      room.state.roundNumber += 1;
    }
    room.state.currentPlayerIndex = nextIdx;
    room.state.turnNumber += 1;
    room.state.turnStartedAt = now;
    room.state.dice = [];
    room.state.held = [false, false, false, false, false];
    room.state.rollsUsed = 0;
    room.updatedAt = now;
    return false;
  }

  finishGame(room, "All 13 categories scored", now);
  return true;
}

export function determineWinnerPubkey(state: GameState): string | null {
  const active = getActivePlayers(state);
  const candidates = active.length > 0 ? active : state.players;
  if (candidates.length === 0) return null;
  let best = candidates[0];
  for (let i = 1; i < candidates.length; i++) {
    if (candidates[i].score > best.score) best = candidates[i];
  }
  return best.pubkey;
}

export function finishGame(room: RoomRecord, reason: string, now = Math.floor(Date.now() / 1000)): void {
  room.status = "FINISHED";
  room.state.endReason = reason;
  room.state.winnerPubkey = determineWinnerPubkey(room.state);
  room.updatedAt = now;
  const winner = room.state.players.find((p) => p.pubkey === room.state.winnerPubkey);
  pushLog(
    room.state,
    {
      actorPubkey: room.state.winnerPubkey ?? "SYSTEM",
      type: "END",
      summary: winner
        ? `Game over: ${reason}. Winner: ${winner.displayName} (${winner.score} pts)!`
        : `Game over: ${reason}.`,
    },
    now,
  );
}

function assertCurrentPlayer(room: RoomRecord, pubkey: string): PlayerState {
  if (room.status !== "ACTIVE") {
    throw new GameRuleError("Game is not currently active", 409);
  }
  const current = room.state.players[room.state.currentPlayerIndex];
  if (!current || current.pubkey !== pubkey) {
    throw new GameRuleError("It is not your turn", 403);
  }
  if (current.conceded) {
    throw new GameRuleError("You have already conceded", 403);
  }
  return current;
}

export function startGame(room: RoomRecord, now = Math.floor(Date.now() / 1000)): void {
  if (room.status !== "LOBBY") {
    throw new GameRuleError("Room has already started or ended", 409);
  }
  if (room.state.players.length < 2) {
    throw new GameRuleError("At least 2 players are required to start");
  }
  if (!room.state.players.every((p) => p.funded)) {
    throw new GameRuleError("All players must fund their buy-in before starting");
  }

  room.fairness.clientSeed = computeClientSeed(
    room.code,
    room.state.players.map((p) => p.pubkey),
  );
  room.fairness.nonce = 0;
  room.fairness.rolls = [];

  for (let i = 0; i < room.state.players.length; i++) {
    const p = room.state.players[i];
    p.seatIndex = i;
    p.score = 0;
    p.scorecard = createEmptyScorecard();
    p.conceded = false;
    p.timeoutStrikes = 0;
  }

  room.state.currentPlayerIndex = 0;
  room.state.roundNumber = 1;
  room.state.turnNumber = 1;
  room.state.turnStartedAt = now;
  room.state.dice = [];
  room.state.held = [false, false, false, false, false];
  room.state.rollsUsed = 0;
  room.state.winnerPubkey = null;
  room.state.endReason = null;
  room.status = "ACTIVE";
  room.updatedAt = now;

  pushLog(
    room.state,
    {
      actorPubkey: room.hostPubkey,
      type: "ROOM",
      summary: `Match started with ${room.state.players.length} players. 13 rounds — roll the dice!`,
    },
    now,
  );
}

export function rollDice(
  room: RoomRecord,
  pubkey: string,
  heldFlags?: readonly boolean[],
  now = Math.floor(Date.now() / 1000),
): { dice: number[]; rollsUsed: number } {
  const player = assertCurrentPlayer(room, pubkey);
  if (room.state.rollsUsed >= MAX_ROLLS_PER_TURN) {
    throw new GameRuleError("All 3 rolls used this turn. Pick a category to score.");
  }

  const effectiveHeld =
    room.state.rollsUsed === 0
      ? [false, false, false, false, false]
      : Array.from({ length: DICE_COUNT }, (_, i) => Boolean(heldFlags ? heldFlags[i] : room.state.held[i]));

  if (room.state.rollsUsed > 0 && effectiveHeld.every(Boolean)) {
    throw new GameRuleError("Release at least one die before rolling again.");
  }

  const clientSeed =
    room.fairness.clientSeed ??
    computeClientSeed(
      room.code,
      room.state.players.map((p) => p.pubkey),
    );
  const nonce = room.fairness.nonce++;
  const nextDice: number[] = [];

  for (let i = 0; i < DICE_COUNT; i++) {
    if (effectiveHeld[i] && room.state.dice.length === DICE_COUNT) {
      nextDice.push(room.state.dice[i]);
    } else {
      nextDice.push(deriveFairDie(room.fairness.serverSeed, clientSeed, nonce, i));
    }
  }

  room.state.dice = nextDice;
  room.state.held = effectiveHeld;
  room.state.rollsUsed += 1;
  player.timeoutStrikes = 0;
  room.updatedAt = now;

  room.fairness.rolls.push({
    nonce,
    turnNumber: room.state.turnNumber,
    actorPubkey: pubkey,
    rollIndex: room.state.rollsUsed,
    dice: [...nextDice],
    held: [...effectiveHeld],
  });

  const yahtzeeShout = isYahtzee(nextDice) ? " 🎉 YAHTZEE!" : "";
  pushLog(
    room.state,
    {
      actorPubkey: pubkey,
      type: "ROLL",
      summary: `${player.displayName} rolled [${nextDice.join(", ")}] (roll ${room.state.rollsUsed}/3)${yahtzeeShout}`,
    },
    now,
  );

  return { dice: [...nextDice], rollsUsed: room.state.rollsUsed };
}

export function toggleHold(
  room: RoomRecord,
  pubkey: string,
  dieIndex: number,
): boolean[] {
  assertCurrentPlayer(room, pubkey);
  if (room.state.rollsUsed === 0 || room.state.dice.length !== DICE_COUNT) {
    throw new GameRuleError("Roll the dice first before holding.");
  }
  if (!Number.isInteger(dieIndex) || dieIndex < 0 || dieIndex >= DICE_COUNT) {
    throw new GameRuleError("Invalid die index.");
  }
  room.state.held[dieIndex] = !room.state.held[dieIndex];
  room.updatedAt = Math.floor(Date.now() / 1000);
  return [...room.state.held];
}

export function chooseCategory(
  room: RoomRecord,
  pubkey: string,
  category: YahtzeeCategory,
  now = Math.floor(Date.now() / 1000),
): { points: number; yahtzeeBonusAwarded: boolean; gameEnded: boolean } {
  const player = assertCurrentPlayer(room, pubkey);
  if (!ALL_CATEGORIES.includes(category)) {
    throw new GameRuleError(`Unknown category: ${category}`);
  }
  if (room.state.rollsUsed === 0 || room.state.dice.length !== DICE_COUNT) {
    throw new GameRuleError("Roll the dice at least once before scoring.");
  }
  if (typeof player.scorecard.categories[category] === "number") {
    throw new GameRuleError(`${CATEGORY_LABELS[category]} is already filled.`);
  }

  let yahtzeeBonusAwarded = false;
  if (isYahtzee(room.state.dice) && player.scorecard.categories.yahtzee === 50) {
    player.scorecard.yahtzeeBonusCount += 1;
    yahtzeeBonusAwarded = true;
  }

  const points = scoreCategory(room.state.dice, category);
  player.scorecard.categories[category] = points;
  const totals = computeScorecardTotals(player.scorecard);
  player.score = totals.grandTotal;
  player.timeoutStrikes = 0;

  const bonusNote = yahtzeeBonusAwarded ? " (+100 Yahtzee bonus!)" : "";
  pushLog(
    room.state,
    {
      actorPubkey: pubkey,
      type: "SCORE",
      summary: `${player.displayName} scored ${points} in ${CATEGORY_LABELS[category]}${bonusNote}. Total: ${player.score}.`,
      pointsDelta: points + (yahtzeeBonusAwarded ? YAHTZEE_BONUS_POINTS : 0),
    },
    now,
  );

  const gameEnded = advanceTurn(room, now);
  return { points, yahtzeeBonusAwarded, gameEnded };
}

export function concedeGame(
  room: RoomRecord,
  pubkey: string,
  reason = "conceded",
  now = Math.floor(Date.now() / 1000),
): { gameEnded: boolean } {
  if (room.status !== "ACTIVE") {
    throw new GameRuleError("Game is not active", 409);
  }
  const player = room.state.players.find((p) => p.pubkey === pubkey);
  if (!player) throw new GameRuleError("Player is not in this room", 404);
  if (player.conceded) throw new GameRuleError("Player has already conceded", 409);

  const wasCurrent = room.state.players[room.state.currentPlayerIndex]?.pubkey === pubkey;
  player.conceded = true;
  pushLog(
    room.state,
    {
      actorPubkey: pubkey,
      type: "CONCEDE",
      summary: `${player.displayName} ${reason}.`,
    },
    now,
  );

  const active = getActivePlayers(room.state);
  if (active.length <= 1) {
    const winner = active[0];
    if (winner) {
      room.status = "FINISHED";
      room.state.endReason = `${player.displayName} ${reason}`;
      room.state.winnerPubkey = winner.pubkey;
      room.updatedAt = now;
      pushLog(
        room.state,
        {
          actorPubkey: winner.pubkey,
          type: "END",
          summary: `Game over: ${winner.displayName} wins by forfeit!`,
        },
        now,
      );
    } else {
      finishGame(room, `${player.displayName} ${reason}`, now);
    }
    return { gameEnded: true };
  }

  if (wasCurrent) {
    const ended = advanceTurn(room, now);
    return { gameEnded: ended };
  }
  room.updatedAt = now;
  return { gameEnded: false };
}

export function resolveTimeout(
  room: RoomRecord,
  turnTimeoutSecs: number,
  maxStrikes: number,
  abandonTimeoutSecs: number,
  now = Math.floor(Date.now() / 1000),
): { gameEnded: boolean; action: string } {
  if (room.status !== "ACTIVE") {
    throw new GameRuleError("Game is not active", 409);
  }
  const elapsed = now - room.state.turnStartedAt;
  const current = room.state.players[room.state.currentPlayerIndex];
  if (elapsed >= abandonTimeoutSecs && current && !current.conceded) {
    const res = concedeGame(room, current.pubkey, "timed out (abandoned)", now);
    return { gameEnded: res.gameEnded, action: "ABANDON_CONCEDE" };
  }
  if (elapsed < turnTimeoutSecs) {
    throw new GameRuleError(`Turn timer has not expired yet (${turnTimeoutSecs - elapsed}s remaining).`, 409);
  }
  if (!current || current.conceded) {
    const ended = advanceTurn(room, now);
    return { gameEnded: ended, action: "SKIP_CONCEDED" };
  }

  current.timeoutStrikes += 1;
  pushLog(
    room.state,
    {
      actorPubkey: current.pubkey,
      type: "TIMEOUT",
      summary: `${current.displayName} missed the turn timer (strike ${current.timeoutStrikes}/${maxStrikes}).`,
    },
    now,
  );
  if (current.timeoutStrikes >= maxStrikes) {
    const res = concedeGame(room, current.pubkey, `forfeited after ${maxStrikes} timeout strikes`, now);
    return { gameEnded: res.gameEnded, action: "STRIKEOUT_CONCEDE" };
  }

  // Zero out first open category on timeout strike so game always advances
  const firstOpen = ALL_CATEGORIES.find((c) => typeof current.scorecard.categories[c] !== "number");
  if (firstOpen) {
    current.scorecard.categories[firstOpen] = 0;
    current.score = computeScorecardTotals(current.scorecard).grandTotal;
  }
  const ended = advanceTurn(room, now);
  return { gameEnded: ended, action: "TIMEOUT_ZERO" };
}

export function sanitizeRoomForViewer(room: RoomRecord) {
  const revealed = room.status === "FINISHED" || room.status === "CANCELLED";
  const currentPlayer = room.state.players[room.state.currentPlayerIndex] ?? null;
  const previews: Partial<Record<YahtzeeCategory, number>> = {};
  if (room.status === "ACTIVE" && currentPlayer && room.state.rollsUsed > 0 && room.state.dice.length === DICE_COUNT) {
    for (const cat of ALL_CATEGORIES) {
      if (typeof currentPlayer.scorecard.categories[cat] !== "number") {
        previews[cat] = scoreCategory(room.state.dice, cat);
      }
    }
  }

  return {
    id: room.id,
    code: room.code,
    name: room.name,
    hostPubkey: room.hostPubkey,
    status: room.status,
    buyInGrains: room.buyInGrains.toString(),
    poolGrains: (room.buyInGrains * BigInt(room.state.players.filter((p) => p.funded).length)).toString(),
    maxPlayers: room.maxPlayers,
    createdAt: room.createdAt,
    updatedAt: room.updatedAt,
    state: {
      currentPlayerIndex: room.state.currentPlayerIndex,
      currentPlayerPubkey: room.status === "ACTIVE" ? (currentPlayer?.pubkey ?? null) : null,
      roundNumber: room.state.roundNumber,
      turnNumber: room.state.turnNumber,
      turnStartedAt: room.state.turnStartedAt,
      dice: room.state.dice,
      held: room.state.held,
      rollsUsed: room.state.rollsUsed,
      previews,
      winnerPubkey: room.state.winnerPubkey,
      endReason: room.state.endReason,
      logs: room.state.logs,
      players: room.state.players.map((p) => ({
        pubkey: p.pubkey,
        displayName: p.displayName,
        funded: p.funded,
        fundingSource: p.fundingSource,
        seatIndex: p.seatIndex,
        score: p.score,
        scorecard: p.scorecard,
        totals: computeScorecardTotals(p.scorecard),
        conceded: p.conceded,
        timeoutStrikes: p.timeoutStrikes,
        joinedAt: p.joinedAt,
      })),
    },
    fairness: {
      serverSeedHash: room.fairness.serverSeedHash,
      serverSeed: revealed ? room.fairness.serverSeed : null,
      revealed,
      clientSeed: room.fairness.clientSeed,
      nonce: room.fairness.nonce,
      rolls: room.fairness.rolls,
    },
  };
}
