import assert from 'node:assert/strict';
import test from 'node:test';
import type { Pool } from './pool-data';
import { comparePoolTokens, snapshotTokenOrder } from './token-identity.ts';

const ethereum: Pool = {
  id: 'ethereum', network: 'ethereum', fee: null, address: '0x88e6a0c2ddd26feeb64f039a2c41296fcb3f5640',
  baseSymbol: 'WETH', baseAddress: '0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2',
  quoteSymbol: 'USDC', quoteAddress: '0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48',
};
const base: Pool = {
  id: 'base', network: 'base', fee: null, address: '0x6c561b446416e1a00e8e93e221854d6ea4171372',
  baseSymbol: 'WETH', baseAddress: '0x4200000000000000000000000000000000000006',
  quoteSymbol: 'USDC', quoteAddress: '0x833589fcd6edb6e08f4c7c32d4f71b54bda02913',
};

test('verifies the asset addresses in either token order and ignores the reported ticker for known contracts', () => {
  assert.deepEqual(comparePoolTokens(ethereum, base), { status: 'verified', order: 'same' });
  assert.deepEqual(comparePoolTokens(ethereum, {
    ...base, baseSymbol: 'USD Coin', quoteSymbol: 'Wrapped Ether', baseAddress: base.quoteAddress!, quoteAddress: base.baseAddress,
  }), { status: 'verified', order: 'reversed' });
});

test('distinguishes ticker collisions, missing mappings, and different pairs', () => {
  assert.equal(comparePoolTokens(ethereum, { ...base, quoteAddress: '0xd9aaec86b65d86f6a7b5b1b0c42ffa531710b6ca' }).status, 'conflict');
  assert.equal(comparePoolTokens(ethereum, { ...base, quoteAddress: undefined }).status, 'unverified');
  assert.equal(comparePoolTokens(ethereum, { ...base, quoteSymbol: 'NOPE', quoteAddress: undefined }).status, 'different');
});

test('verifies Solana mints with exact case', () => {
  const euros = { ...ethereum, baseSymbol: 'EURC', baseAddress: '0x1abaea1f7c830bd89acc67ec4af516284b1bc33c' };
  const solana: Pool = {
    ...euros, network: 'solana', baseAddress: 'HzwqbKZw8HxMN6bF2yFZNrht3c2iXXzpKcFu7uBEDKtr',
    quoteAddress: 'EPjFWdd5AufqSSqeM2N1xzybapC8G4wEGGkZwyTDt1v',
  };
  assert.equal(comparePoolTokens(euros, solana).status, 'verified');
  assert.equal(comparePoolTokens(euros, { ...solana, baseAddress: solana.baseAddress.toLowerCase() }).status, 'conflict');
});

test('orients existing saved snapshots and rejects reported contracts that changed', () => {
  assert.equal(snapshotTokenOrder(base, { ...base, quoteAddress: undefined }), 'same');
  assert.equal(snapshotTokenOrder(base, { ...base, baseAddress: base.quoteAddress!, quoteAddress: base.baseAddress }), 'reversed');
  assert.equal(snapshotTokenOrder(base, { ...base, quoteAddress: ethereum.quoteAddress }), undefined);
  assert.equal(snapshotTokenOrder(base, { ...base, address: ethereum.address }), undefined);
});
