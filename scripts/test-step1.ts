import assert from 'node:assert/strict';
import {
  calculateLockoutSeconds,
  constantTimeEqual,
  DEFAULT_PBKDF2_ITERATIONS,
  formatLockoutRemaining,
  hashNewPin,
  isValidPinFormat,
  sanitizePinInput,
  verifyPinHash,
} from '../src/lib/pinCrypto';
import { assertNoSecretKeys, buildAndValidateBackupPayload } from '../src/lib/backupService';

async function main() {
  console.log('Running Step 1 unit tests...');

  // 1. PIN format validation & sanitization
  assert.equal(isValidPinFormat('12345'), false, '5-digit PIN must be rejected');
  assert.equal(isValidPinFormat('123456'), true, '6-digit PIN must be accepted');
  assert.equal(isValidPinFormat('123456789012'), true, '12-digit PIN must be accepted');
  assert.equal(isValidPinFormat('1234567890123'), false, '13-digit PIN must be rejected');
  assert.equal(isValidPinFormat('12ab56'), false, 'Non-numeric PIN must be rejected');
  assert.equal(sanitizePinInput('12a-34 5678901234'), '123456789012', 'Sanitizer strips non-digits and caps at 12');

  // 2. Constant-time comparison
  assert.equal(constantTimeEqual(new Uint8Array([1, 2, 3]), new Uint8Array([1, 2, 3])), true);
  assert.equal(constantTimeEqual(new Uint8Array([1, 2, 3]), new Uint8Array([1, 2, 4])), false);
  assert.equal(constantTimeEqual(new Uint8Array([1, 2]), new Uint8Array([1, 2, 3])), false);

  // 3. PBKDF2-SHA-256 hashing & random salt uniqueness
  const h1 = await hashNewPin('482910');
  const h2 = await hashNewPin('482910');
  assert.equal(h1.iterations, DEFAULT_PBKDF2_ITERATIONS);
  assert.notEqual(h1.pinSalt, h2.pinSalt, 'Each hash must generate a unique random salt');
  assert.notEqual(h1.pinHash, h2.pinHash, 'Same PIN with different salts must produce different hashes');
  assert.ok(h1.pinHash.length >= 32 && h1.pinHash.length <= 128, 'pinHash length within rules bounds');
  assert.ok(h1.pinSalt.length >= 16 && h1.pinSalt.length <= 64, 'pinSalt length within rules bounds');

  // 4. Verification positive & negative cases
  assert.equal(await verifyPinHash('482910', h1.pinHash, h1.pinSalt, h1.iterations), true);
  assert.equal(await verifyPinHash('482911', h1.pinHash, h1.pinSalt, h1.iterations), false);
  assert.equal(await verifyPinHash('1234', h1.pinHash, h1.pinSalt, h1.iterations), false);
  assert.equal(await verifyPinHash('482910', h1.pinHash, h1.pinSalt, 100), false, 'Reject weak iteration count');

  // 5. Reject hashing invalid PIN
  await assert.rejects(() => hashNewPin('1234'), /6 to 12 digits/);

  // 6. Escalating lockout schedule
  assert.equal(calculateLockoutSeconds(1), 0);
  assert.equal(calculateLockoutSeconds(4), 0);
  assert.equal(calculateLockoutSeconds(5), 60);
  assert.equal(calculateLockoutSeconds(7), 60);
  assert.equal(calculateLockoutSeconds(8), 300);
  assert.equal(calculateLockoutSeconds(9), 300);
  assert.equal(calculateLockoutSeconds(10), 900);
  assert.equal(calculateLockoutSeconds(25), 900);
  assert.equal(formatLockoutRemaining(45), '45s');
  assert.equal(formatLockoutRemaining(60), '1m');
  assert.equal(formatLockoutRemaining(125), '2m 5s');

  // 7. Backup serializer strips secrets, converts timestamps, verifies round-trip counts
  const fakeTimestamp = { toDate: () => new Date('2027-01-01T10:00:00.000Z') };
  const result = buildAndValidateBackupPayload(
    'fam_test_1',
    {
      ownerId: 'uid_parent',
      name: 'The Honeywood Family',
      currencyName: 'Gummy Coins',
      parentPin: '9999', // must be stripped!
      pinHash: 'should-be-stripped',
      timezone: 'Europe/London',
      schemaVersion: 2,
      createdAt: fakeTimestamp,
    },
    {
      children: [
        {
          id: 'ch_1',
          name: 'Maya',
          status: 'active',
          pinSalt: 'must-strip',
          coinBalance: 48,
        },
      ],
      transactions: [{ id: 'tx_1', childId: 'ch_1', amountCoins: 10 }],
      jobs: [{ id: 'job_1', childId: 'ch_1', title: 'Tidy room' }],
      bills: [],
      savings: [],
      shopItems: [],
      shopRequests: [],
      adventures: [],
      commitments: [],
      concerns: [],
      goodnessEvents: [],
      heroEvents: [],
    },
    '2027-01-01T12:00:00.000Z'
  );

  assert.equal(result.totalRecords, 3);
  assert.equal(result.counts.children, 1);
  assert.equal(result.counts.transactions, 1);
  assert.equal(result.counts.jobs, 1);
  assert.equal(result.payload.secretsExcluded, true);
  assert.equal('parentPin' in result.payload.family, false);
  assert.equal('pinHash' in result.payload.family, false);
  assert.equal('pinSalt' in result.payload.collections.children[0], false);
  assert.deepEqual(result.payload.family.createdAt, {
    __type: 'timestamp',
    iso: '2027-01-01T10:00:00.000Z',
  });
  assert.ok(!result.json.includes('9999'), 'Legacy plaintext PIN must not appear in backup JSON');
  assert.ok(!result.json.includes('should-be-stripped'), 'pinHash must not appear in backup JSON');
  assert.ok(!result.json.includes('must-strip'), 'pinSalt must not appear in backup JSON');

  // 8. Secret guard throws on direct secret key
  assert.throws(
    () => assertNoSecretKeys({ nested: { pinHash: 'abc' } }),
    /forbidden secret field/
  );
  assert.throws(
    () => assertNoSecretKeys({ parentPin: '123456' }),
    /forbidden secret field/
  );
  assert.throws(
    () => assertNoSecretKeys({ pinCredentials: [] }),
    /forbidden secret field/
  );

  console.log('PASS: All Step 1 unit tests passed (PIN crypto, lockout throttling, backup verification & secret exclusion).');
}

main().catch((err) => {
  console.error('FAIL:', err);
  process.exit(1);
});
