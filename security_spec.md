# The Bank of Gummy — Security Specification (Stage 1 + Stage 2)

## 1. Architecture & Honest Limitations (Firebase Starter Tier)
- One parent-owned Google-authenticated Firebase account (`request.auth.uid`) owns each household under `/families/{familyId}`.
- **No separate child Firebase accounts** exist on the Starter Tier. Family PINs (minimum 6 digits, PBKDF2-SHA-256 with 16-byte random salt and 150,000 iterations) are **app-level household safeguards** for shared family devices — they are **not** database-level RBAC or cryptographic isolation against a person who already holds the signed-in Google session in browser DevTools.
- **No Cloud Functions / Admin SDK / Cloud Scheduler**: all rules and transactions run client-side under the signed-in parent's Firestore Security Rules.
- **Backup exports** explicitly strip `parentPin`, `pinHash`, `pinSalt`, and `pinCredentials` and verify absence after JSON round-trip parsing.

## 2. Data Invariants
1. Every document in `/families/{familyId}` and all nested subcollections belongs to a verified authenticated Google user (`request.auth != null && request.auth.token.email_verified == true`) whose `uid` equals `ownerId`.
2. Master Gate: Every subcollection `get`/`create`/`update`/`delete` verifies that the parent `/families/{familyId}` exists and has `ownerId == request.auth.uid`. Every `allow list` verifies `resource.data.ownerId == request.auth.uid` so queries cannot bypass ownership boundaries.
3. `ownerId` and `createdAt` are immutable on all documents; `createdAt` and `updatedAt` must equal `request.time`.
4. **Plaintext PIN prohibition**: Creating a new `Family` document requires `schemaVersion == 2`, `timezone`, and `inactivityTimeoutMinutes`, and forbids `parentPin`. Updating a legacy `Family` document forbids setting or changing `parentPin` to any non-empty value (only clearing to `''` is permitted).
5. **Hashed PIN credentials (`/families/{familyId}/pinCredentials/{credId}`)**:
   - `pinHash` length `32..128`, `pinSalt` length `16..64`, `iterations` `100000..1000000`, `failedAttempts` `0..1000`, `lockedUntil` timestamp or `null`.
   - `subjectType` and `subjectId` are immutable; child credentials require the referenced child doc to exist.
   - `allow delete: if false;` (credentials are overwritten cleanly on PIN reset).
6. **Soft-archiving children**: `ChildProfile.status` accepts `'active'` or `'archived'` (optional when reading pre-Step-1 legacy records). The Step 1 UI archives/restores children instead of deleting history.
7. `transactions` and `goodnessEvents` are append-only immutable ledgers (`allow update, delete: if false;`).
8. **Stage 2 Coin balance & ledger invariants**:
   - Single whole-number `coinBalance` per child (`0..1000000`). No overdrafts, no reserved balance.
   - `amountCoins` on `transactions` is a non-zero integer (`-1000000..1000000`, `!= 0`).
   - When `balanceBefore` is present (all Stage 2+ writes), Firestore rules verify `balanceBefore + amountCoins == balanceAfter`.
   - `lastLedgerSeq` (`0..100000000`) and `ledgerSeq` (`1..100000000`) track monotonic per-child ledger sequence.
   - **Deterministic reversal ID**: `type == 'reversal'` requires `txId == 'rev_' + reversesTxId`, requires the original transaction to exist, and forbids reversing another reversal. Combined with `allow update, delete: if false;`, double reversals are prevented at the database-rules level.
   - **Deterministic opening-balance ID**: `type == 'opening_balance'` requires `txId == 'opening_' + childId`, `amountCoins > 0`, and `balanceBefore == 0`, preventing duplicate opening-balance entries on child initialization.
   - **Honest limitation**: Because there are no Cloud Functions / Admin SDK and one parent Google account handles both Parent and Child Mode on shared devices, manual-adjustment UI separation is app-level rather than database-level RBAC.
9. **Hero Score invariants (replaces numerical Goodness bonuses/reductions)**:
   - Children store only `heroLevel` (`1..5`) and `heroThumbs` (`0..4`) — no hidden progress counters. Existing children without these fields default to Level 1 with 0 thumbs; legacy `goodnessScore` is optional and never carried over.
   - `heroEvents` is append-only immutable (`allow update, delete: if false;`), requires `direction in ['up', 'down']`, non-empty `reason` (`1..120`), `levelBefore`/`levelAfter` (`1..5`), `thumbsBefore`/`thumbsAfter` (`0..4`), `changed` bool, and never creates Coin transactions. Legacy `goodnessEvents` remains preserved read-only (`allow update, delete: if false;`).
   - `families.heroShopDiscounts` validates fixed integer Coin discounts (`0..100000`) for keys `'1'..'5'`.
   - `transactions` and `shopRequests` optionally store locked `originalPriceCoins`, `discountCoins`, `finalPriceCoins` (`0..1000000`). Pre-paid `shopRequests` (`deductedCoins > 0`) cannot have their locked price fields altered on update.
   - Numerical Goodness bonuses and reductions are removed from Jobs, Star Savings, Shop, and Judge. Hero Score affects only Shop discounts.
10. **Stage 8 Gummy Judge & Family Commitment invariants (Part 2 Outcomes & Corrections)**:
   - `concerns` are never deletable (`allow delete: if false;`).
   - Each final decision chooses one `adjustmentMode`: `'coins_only' | 'hero_only' | 'both' | 'neither'`, while warnings and time-based privilege restrictions (record only) can accompany any mode.
   - Decision, Coin movement (capped at available balance on deduction, recording both `requestedCoins` and `actualCoins`), and Hero Score thumb (`applyHeroThumb` + `heroEvents` linked via `relatedConcernId`) save in one atomic `runTransaction` so they all succeed or all fail.
   - Once written, `originalDecision` is immutable in Firestore rules (`incoming().originalDecision == existing().originalDecision`).
   - Corrections never edit or delete original decisions, Coin transactions, or Hero events; they append to `corrections` / `correctedTxIds` / `correctedHeroEventIds` (cannot shrink when `< 20`) and write new linked immutable `transactions` (`rev_`, `cred_`, `jamend_`) and/or `heroEvents` (`he_jcorr_`). If an original thumb had no effect at a limit (`changed == false`), a correction note is recorded instead.
   - Deterministic IDs (`jfine_*_initial`, `jcomp_*_initial`, `he_jdg_*_initial`, `rev_*`, `jamend_*_corr_*`, `he_jcorr_*`) prevent duplicate decisions and duplicate corrections.
   - Parents may amend warnings, privilege restrictions, explanations, and follow-up records without altering `originalDecision`; `auditTrail` is bounded (`<= 20`) and cannot shrink on update (`incoming.auditTrail.size() >= existing.auditTrail.size()` unless already at cap 20).
   - `commitments` support statuses `awaiting_response`, `scheduled`, `completed`, `postponed`, `cancelled` (plus legacy `active`, `kept`, `needs_talk`), dual parent/child confirmation, and child disputes even after a parent marks a commitment completed (via deterministic `con_disp_<commitmentId>` concern IDs).
   - `families.weeklyAdventureOffer` validates shape and bounded 2-item `optionIds`; confirming a day creates a deterministic `com_adv_<weekKey>_<childId>_<adventureId>` commitment to prevent duplicates.
11. Terminal states remain locked for financial records:
   - `jobs` with `status == 'approved'` cannot be updated.
   - `savings` with `status in ['matured', 'withdrawn_early']` cannot be updated.
   - `shopRequests` with `status in ['approved', 'declined', 'cancelled']` cannot be updated.
12. Every document ID path variable matches `^[a-zA-Z0-9_\-]+$` and has length `<= 128`.

## 3. The "Dirty Dozen" Payloads (All Must Fail with PERMISSION_DENIED)
1. **Unauthenticated read/write**: `auth = null` attempting `get /families/fam1`.
2. **Unverified email spoofing**: `auth = { uid: 'u1', token: { email_verified: false } }` creating `/families/fam1`.
3. **Owner ID spoofing**: `u1` creating `/families/fam1` with `{ ownerId: 'u2', ... }`.
4. **Shadow field injection**: `u1` creating `/families/fam1` with extra field `isAdmin: true`.
5. **Plaintext parentPin injection**: `u1` creating `/families/fam1` with `parentPin: '123456'` or updating an existing family's `parentPin` to a non-empty string.
6. **Cross-family read**: `u2` reading `/families/fam1/children/c1` or `/families/fam1/pinCredentials/parent` owned by `u1`.
7. **ID poisoning**: `u1` creating `/families/bad$id!space` or a 1,500-char doc ID.
8. **Timestamp forgery**: `u1` creating `/families/fam1/jobs/j1` with client `createdAt` not equal to `request.time`.
9. **Weak PIN iterations / credential deletion**: `u1` writing `iterations: 1000` or deleting `/families/fam1/pinCredentials/parent`.
10. **Negative balance / invalid Goodness score**: `u1` updating `child.coinBalance` to `-50`, creating a `goodnessEvents` doc with `scoreAfter: 40` or `delta: 0`.
11. **Terminal state unlock, ledger tampering, or Judge audit deletion**: `u1` mutating an `approved` job, calling `update`/`delete` on `/families/fam1/transactions/tx1` or `/families/fam1/concerns/con1`, shrinking `concerns.auditTrail`, writing `balanceBefore: 10, amountCoins: 5, balanceAfter: 99`, creating a zero-coin transaction, or creating a duplicate reversal with a random doc ID.
12. **Blanket list query**: `u2` issuing a collection list query without matching `ownerId == request.auth.uid`.

## 4. Relationships
- Master Source of Truth: `/families/{familyId}` (`ownerId == request.auth.uid`).
- All subcollections (`children`, `pinCredentials`, `transactions`, `jobs`, `bills`, `savings`, `shopItems`, `shopRequests`, `adventures`, `commitments`, `concerns`, `goodnessEvents`) derive access exclusively from the parent family's `ownerId`.
- Creating child-linked records (including child `pinCredentials`) checks `exists(/databases/$(database)/documents/families/$(familyId)/children/$(childId))` to prevent orphaned records.
- **Shared-UID Reminder**: Because Starter Tier uses one Google account per household, separation between parent controls (Goodness edits, Judge final decisions/amendments, weekly adventure confirmation) and child actions (Judge responses, raising concerns, choosing from 2 weekly adventures, confirming/disputing commitments) is enforced at the app UI/PIN level, not via separate Firestore UIDs.


