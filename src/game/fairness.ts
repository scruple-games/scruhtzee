/**
 * Provably-fair commit-reveal randomness for Scruhtzee.
 *
 * Uses HMAC-SHA256(serverSeed, `${clientSeed}:roll:${nonce}:${dieIndex}:${round}`)
 * with rejection sampling (reject bytes >= 252, since 252 = 42 * 6) for unbiased
 * 1..6 die rolls.
 */

import { createHash, createHmac, randomBytes } from "node:crypto";

export function generateServerSeed(): { serverSeed: string; serverSeedHash: string } {
  const serverSeed = randomBytes(32).toString("hex");
  const serverSeedHash = sha256Hex(serverSeed);
  return { serverSeed, serverSeedHash };
}

export function sha256Hex(input: string): string {
  return createHash("sha256").update(input, "utf8").digest("hex");
}

export function computeClientSeed(roomCode: string, playerPubkeys: readonly string[]): string {
  const sorted = [...playerPubkeys].map((p) => p.toLowerCase()).sort();
  return sha256Hex(`${roomCode.toUpperCase()}:${sorted.join(",")}`);
}

export function hmacSha256Bytes(keyHex: string, message: string): Buffer {
  return createHmac("sha256", keyHex).update(message, "utf8").digest();
}

export function deriveFairDie(
  serverSeed: string,
  clientSeed: string,
  nonce: number,
  dieIndex: number,
): number {
  for (let round = 0; round < 32; round++) {
    const buf = hmacSha256Bytes(serverSeed, `${clientSeed}:roll:${nonce}:${dieIndex}:${round}`);
    for (let i = 0; i < buf.length; i++) {
      const b = buf[i];
      if (b < 252) return (b % 6) + 1;
    }
  }
  const buf = hmacSha256Bytes(serverSeed, `${clientSeed}:roll:${nonce}:${dieIndex}:fallback`);
  return (buf[0] % 6) + 1;
}
