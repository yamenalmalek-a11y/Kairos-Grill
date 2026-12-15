# Kairos Grill — Security Specification

## 1. Data Invariants
1. **Verified Staff RBAC (Owner + Supervisors)**:
   - The restaurant Owner (`yamenalmalek@gmail.com` with `request.auth.token.email_verified == true`) has exclusive authority to initialize/rotate the Kitchen Vault PIN and add/pause/remove Supervisors in `/supervisors/{supervisorId}`.
   - Each supervisor document is keyed by deterministic ID `sup_<sha256_base64url(email.lower())>`, verified in Firestore Rules against `request.auth.token.email` (`email_verified == true`) and `active == true`.
   - Regular customers and unauthenticated guests cannot list, read, update, or delete `/orders`, `/complaints`, or `/supervisors`.
2. **End-to-End Encrypted Customer PII**: Customer names, phone numbers, delivery addresses, GPS coordinates, and notes in `/orders` and `/complaints` are encrypted in the browser with the restaurant's RSA-OAEP-256 + AES-256-GCM public key stored in `/kitchenVault/rostock`.
3. **Non-Readable Private Key & Write Secret**: The restaurant's RSA Private Key and `adminWriteSecret` are stored inside `/kitchenVault/rostock` wrapped with AES-256-GCM derived from the owner's Secret PIN via PBKDF2 (100,000 iterations).
4. **Write-Only Admin Proof Verification**: `/adminProofs/{proofId}` is strictly write-only (`allow read: if false`). Updating `/orders`, `/orderTracking`, `/complaints`, or `/kitchenVault/rostock` requires both `isStaff()` (or `isOwner()` for vault rotation) and an atomic batch write creating an `adminProofs` document whose `hashing.sha256(adminSecret).toBase64()` matches `/kitchenVault/rostock.adminSecretHash`.
5. **Non-PII Customer Order Tracking**: Customers track live order status via `/orderTracking/{orderId}` with a high-entropy random ID (`size() >= 20`). Collection `list` on `/orderTracking` is forbidden (`allow list: if false`).
6. **Atomic Order Dispatch**: Creating `/orders/{orderId}` requires `existsAfter(/orderTracking/{orderId})` and vice versa.
7. **E2EE Encrypted Customer Contacts**: Customer emails and phone numbers captured at checkout or added by staff are encrypted with RSA-OAEP-256 + AES-256-GCM in `/customerContacts/{contactId}`. Only `isStaff()` can read, list, or delete contact records; guests can only create checkout records (`source == 'order'`) with high-entropy IDs and cannot read or overwrite existing entries.
8. **Staff-Published Announcements & Offers**: `/promoCampaigns/{campaignId}` allows public reads only for `active == true` storefront records with validated `https://`, `http://`, or `/assets/` video URLs; creation, updates, and deletion are strictly gated to `isStaff()`.

## 2. Adversarial Test Vectors ("Dirty Dozen")
1. **Email Spoofing Attack**: Signed-in user with `email: "yamenalmalek@gmail.com"` and `email_verified: false` attempts to list `/orders` or create `/supervisors/sup_test` -> `PERMISSION_DENIED`.
2. **Customer Reading Orders**: Signed-in regular customer (`other@gmail.com`) attempts `get` or `list` on `/orders` or `/complaints` -> `PERMISSION_DENIED`.
3. **Self-Assigned Supervisor Escalation**: Regular customer attempts `setDoc(/supervisors/sup_self, { role: 'supervisor', active: true, ... })` -> `PERMISSION_DENIED`.
4. **Deactivated Supervisor Access**: Previously added supervisor with `active: false` attempts to list `/orders` or update order status -> `PERMISSION_DENIED`.
5. **Supervisor Trying to Add Supervisors**: Active supervisor attempts to create/delete `/supervisors/*` -> `PERMISSION_DENIED`.
6. **Supervisor Trying to Rotate Kitchen PIN**: Active supervisor attempts to update `/kitchenVault/rostock` -> `PERMISSION_DENIED`.
7. **Shadow Field Injection on Supervisor**: Owner attempts to add a supervisor doc with an extra ghost field (`isOwner: true`) -> `PERMISSION_DENIED`.
8. **Invalid Supervisor ID Poisoning**: Owner attempts to create `/supervisors/bad.id@host` or oversized ID (`>128` chars) -> `PERMISSION_DENIED`.
9. **Immutable Supervisor Email Mutation**: Owner attempts to overwrite `email` or `addedByUid` on an existing supervisor doc -> `PERMISSION_DENIED`.
10. **Guest Reading Order Tracking List**: Guest attempts `list` on `/orderTracking` -> `PERMISSION_DENIED`.
11. **Order Creation Without Atomic Tracking Doc**: Customer attempts to create `/orders/ord_xxx` without batch-creating `/orderTracking/ord_xxx` -> `PERMISSION_DENIED`.
12. **Oversized Payload / Denial-of-Wallet**: Customer submits `customerName` > 80 chars or `items` > 50 items -> `PERMISSION_DENIED`.
