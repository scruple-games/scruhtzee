import assert from "node:assert/strict";
import test from "node:test";
import {
  ALL_CATEGORIES,
  chooseCategory,
  computeScorecardTotals,
  createEmptyScorecard,
  createInitialGameState,
  rollDice,
  scoreCategory,
  startGame,
  toggleHold,
  UPPER_BONUS_POINTS,
  YAHTZEE_BONUS_POINTS,
} from "../src/game/engine.ts";
import { generateServerSeed } from "../src/game/fairness.ts";
import type { RoomRecord } from "../src/types.ts";

function makeActiveRoom(): RoomRecord {
  const { serverSeed, serverSeedHash } = generateServerSeed();
  const room: RoomRecord = {
    id: "room-y1",
    code: "YHTZ01",
    name: "Test Table",
    hostPubkey: "a".repeat(64),
    status: "LOBBY",
    buyInGrains: 1_000_000n,
    maxPlayers: 2,
    state: createInitialGameState(1000),
    fairness: { serverSeed, serverSeedHash, clientSeed: null, nonce: 0, rolls: [] },
    createdAt: 1000,
    updatedAt: 1000,
  };
  room.state.players.push(
    {
      pubkey: "a".repeat(64),
      displayName: "Alice",
      funded: true,
      fundingSource: "NOTE",
      fundingRef: "ra",
      seatIndex: 0,
      score: 0,
      scorecard: createEmptyScorecard(),
      conceded: false,
      timeoutStrikes: 0,
      joinedAt: 1000,
    },
    {
      pubkey: "b".repeat(64),
      displayName: "Bob",
      funded: true,
      fundingSource: "NOTE",
      fundingRef: "rb",
      seatIndex: 1,
      score: 0,
      scorecard: createEmptyScorecard(),
      conceded: false,
      timeoutStrikes: 0,
      joinedAt: 1000,
    },
  );
  startGame(room, 1000);
  return room;
}

test("scores all 13 Yahtzee categories accurately", () => {
  assert.equal(scoreCategory([1, 1, 1, 2, 3], "ones"), 3);
  assert.equal(scoreCategory([2, 2, 4, 5, 6], "twos"), 4);
  assert.equal(scoreCategory([3, 3, 3, 3, 1], "threeOfAKind"), 13);
  assert.equal(scoreCategory([3, 3, 3, 3, 1], "fourOfAKind"), 13);
  assert.equal(scoreCategory([2, 2, 3, 3, 3], "fullHouse"), 25);
  assert.equal(scoreCategory([1, 2, 3, 4, 6], "smallStraight"), 30);
  assert.equal(scoreCategory([2, 3, 4, 5, 6], "largeStraight"), 40);
  assert.equal(scoreCategory([1, 2, 3, 4, 5], "largeStraight"), 40);
  assert.equal(scoreCategory([5, 5, 5, 5, 5], "yahtzee"), 50);
  assert.equal(scoreCategory([1, 2, 3, 4, 5], "chance"), 15);
  assert.equal(scoreCategory([1, 1, 2, 3, 4], "fullHouse"), 0);
});

test("awards upper bonus (+35) at 63+ and tracks Yahtzee bonus (+100)", () => {
  const card = createEmptyScorecard();
  card.categories.ones = 3;
  card.categories.twos = 6;
  card.categories.threes = 9;
  card.categories.fours = 12;
  card.categories.fives = 15;
  card.categories.sixes = 18; // sum = 63
  card.categories.yahtzee = 50;
  card.yahtzeeBonusCount = 1;
  const totals = computeScorecardTotals(card);
  assert.equal(totals.upperSum, 63);
  assert.equal(totals.upperBonus, UPPER_BONUS_POINTS);
  assert.equal(totals.yahtzeeBonus, YAHTZEE_BONUS_POINTS);
  assert.equal(totals.grandTotal, 63 + 35 + 50 + 100);
});

test("hold/unhold preserves held dice across rerolls and enforces 3-roll limit", () => {
  const room = makeActiveRoom();
  const alice = room.state.players[0].pubkey;

  const r1 = rollDice(room, alice);
  assert.equal(r1.rollsUsed, 1);
  assert.equal(r1.dice.length, 5);
  const keptValue = r1.dice[0];
  toggleHold(room, alice, 0);

  const r2 = rollDice(room, alice);
  assert.equal(r2.rollsUsed, 2);
  assert.equal(r2.dice[0], keptValue);

  const r3 = rollDice(room, alice);
  assert.equal(r3.rollsUsed, 3);
  assert.throws(() => rollDice(room, alice), /All 3 rolls used/);
});

test("full 13-round 2-player game finishes cleanly and sets winner", () => {
  const room = makeActiveRoom();
  for (let round = 0; round < ALL_CATEGORIES.length; round++) {
    const cat = ALL_CATEGORIES[round];
    for (let seat = 0; seat < 2; seat++) {
      const pk = room.state.players[room.state.currentPlayerIndex].pubkey;
      rollDice(room, pk);
      const res = chooseCategory(room, pk, cat);
      if (round === ALL_CATEGORIES.length - 1 && seat === 1) {
        assert.equal(res.gameEnded, true);
      } else {
        assert.equal(res.gameEnded, false);
      }
    }
  }
  assert.equal(room.status, "FINISHED");
  assert.ok(room.state.winnerPubkey);
  assert.ok(room.fairness.rolls.length === 26);
});
