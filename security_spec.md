# The Bank of Gummy — Security Specification

## 1. Data Invariants
1. Every document in `/families/{familyId}` and all nested subcollections belongs to a verified authenticated Google user (`request.auth != null && request.auth.token.email_verified == true`) whose `uid` equals `ownerId`.
2. Master Gate: Every subcollection read/write verifies that the parent `/families/{familyId}` exists and has `ownerId == request.auth.uid`.
3. `ownerId` and `createdAt` are immutable on all documents; `createdAt` and `updatedAt` must equal `request.time`.
4. `transactions` and `goodnessEvents` are append-only immutable ledgers (`allow update, delete: if false;`).
5. `coinBalance` is always an integer `>= 0` and `<= 1000000`; `goodnessScore` is always an integer between `0` and `100`.
6. Terminal states are locked:
   - `jobs` with `status == 'approved'` cannot be updated.
   - `savings` with `status in ['matured', 'withdrawn_early']` cannot be updated.
   - `shopRequests` with `status in ['approved', 'declined']` cannot be updated.
   - `concerns` with `status == 'resolved'` cannot be updated.
   - `commitments` with `status == 'kept'` cannot be updated.
7. Every document ID path variable matches `^[a-zA-Z0-9_\-]+$` and has length `<= 128`.
8. Every `allow list` verifies `resource.data.ownerId == request.auth.uid` so queries cannot bypass ownership boundaries.

## 2. The "Dirty Dozen" Payloads (All Must Fail with PERMISSION_DENIED)
1. **Unauthenticated read/write**: `auth = null` attempting `get /families/fam1`.
2. **Unverified email spoofing**: `auth = { uid: 'u1', token: { email_verified: false } }` creating `/families/fam1`.
3. **Owner ID spoofing**: `u1` creating `/families/fam1` with `{ ownerId: 'u2', ... }`.
4. **Shadow field injection**: `u1` creating `/families/fam1` with extra field `isAdmin: true`.
5. **Cross-family read**: `u2` reading `/families/fam1/children/c1` owned by `u1`.
6. **ID poisoning**: `u1` creating `/families/bad$id!space` or a 1,500-char doc ID.
7. **Timestamp forgery**: `u1` creating `/families/fam1/jobs/j1` with client `createdAt` not equal to `request.time`.
8. **Negative balance / invalid Goodness score**: `u1` updating `child.coinBalance` to `-50` or `goodnessScore` to `150`.
9. **Terminal state unlock**: `u1` mutating an `approved` job back to `open`.
10. **Ledger tampering**: `u1` calling `update` or `delete` on `/families/fam1/transactions/tx1`.
11. **Unbounded array poisoning**: `u1` updating `adventure.favoriteChildIds` with 20 elements (max 12) or non-string element `[123]`.
12. **Blanket list query**: `u2` issuing a collection list query without matching `ownerId == request.auth.uid`.

## 3. Relationships
- Master Source of Truth: `/families/{familyId}` (`ownerId == request.auth.uid`).
- All subcollections (`children`, `transactions`, `jobs`, `bills`, `savings`, `shopItems`, `shopRequests`, `adventures`, `commitments`, `concerns`, `goodnessEvents`) derive access exclusively from the parent family's `ownerId`.
- Creating child-linked records (`transactions`, `jobs`, `bills`, `savings`, `shopRequests`, `commitments`, `concerns`, `goodnessEvents`) checks `exists(/databases/$(database)/documents/families/$(familyId)/children/$(incoming().childId))` to prevent orphaned records.
