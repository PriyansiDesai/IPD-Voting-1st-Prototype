// Hash-linked ledger, mirroring voting/core/vol4_blockchain.py (genesis block at index 0).
import type { Block } from '../types/api';
import { sha256Hex } from './sha256';

export const ZERO_HASH = '0'.repeat(64);

export function blockHash(b: Omit<Block, 'hash'>): string {
  return sha256Hex(`${b.index}|${b.timestamp}|${b.prev_hash}|${b.encrypted_vote}`);
}

export function genesisBlock(timestamp: string): Block {
  const b = { index: 0, timestamp, prev_hash: ZERO_HASH, encrypted_vote: 'GENESIS' };
  return { ...b, hash: blockHash(b) };
}

export function nextBlock(chain: Block[], timestamp: string, encryptedVote: string): Block {
  const prev = chain[chain.length - 1];
  const b = { index: prev.index + 1, timestamp, prev_hash: prev.hash, encrypted_vote: encryptedVote };
  return { ...b, hash: blockHash(b) };
}

/** Recomputes every hash and link. A block is invalid if its own hash or its link to the previous block is wrong. */
export function verifyChain(chain: Block[]) {
  const blocks = chain.map((b, i) => {
    const hashOk = blockHash(b) === b.hash;
    const linkOk = i === 0 ? b.prev_hash === ZERO_HASH : b.prev_hash === chain[i - 1].hash;
    return { ...b, valid: hashOk && linkOk };
  });
  // Once one block is broken, everything after it is untrustworthy too.
  const firstInvalid = blocks.findIndex((b) => !b.valid);
  if (firstInvalid >= 0) for (let i = firstInvalid; i < blocks.length; i++) blocks[i].valid = false;
  return { blocks, chain_valid: firstInvalid < 0, first_invalid_index: firstInvalid < 0 ? null : firstInvalid };
}
