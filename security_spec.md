# Security Specification — Sheru Esports (IP Guard, APK & Referral Sync)

## 1. Data Invariants
1. **IP Multi-Account Protection (`ipLimits/{ipDocId}`, `ipAccessRequests/{requestId}`)**:
   - Regular users MUST NOT directly read, list, create, update, or delete `/ipLimits` or `/ipAccessRequests` from the Firestore client SDK.
   - All user IP limit checks, account registration increments, and extra-slot requests run strictly server-side through `/api/auth/ip-guard` (using Firebase Admin SDK + verified `Authorization: Bearer <idToken>`).
   - Only verified Admin (`isAdmin()`) may read, list, approve, reject, reset, or block records in `/ipLimits` and `/ipAccessRequests`.
2. **User IP Field Integrity (`/users/{userId}`)**:
   - Users can set `registrationIp`, `lastIp`, and `ipDocId` (<= 128 chars) only during initial account creation or via server-side Admin SDK.
   - Client-side profile updates (`allow update`) strictly disallow non-admin users from modifying `registrationIp`, `lastIp`, `ipDocId`, `isAdmin`, or `isBanned`.
3. **Public APK Release Metadata (`appSettings/apk_release`)**:
   - Unauthenticated `/invite/:refCode` visitors can `get` ONLY `appSettings/apk_release` (non-sensitive APK filename/version/download URL) plus single-document reads on `apkReleases/{releaseId}` and `apkChunks/{chunkId}`.
   - All other `appSettings` docs (`security_ip`, `referral_support`, `login_popup`, `maintenance`, `apk_builder`) require `isSignedIn()` for read and `isAdmin()` for write.

## 2. Adversarial Payloads Blocked
- Client writing `ipLimits/{ipDocId}` with `extraSlotsApproved: 999` or `allowUnlimited: true` -> DENIED (`isAdmin()` required).
- Non-admin listing `/ipLimits` or `/ipAccessRequests` to scrape user emails/IPs -> DENIED (`isAdmin()` required).
- Unauthenticated `get` on `appSettings/security_ip` or `appSettings/apk_builder` -> DENIED (`settingId == 'apk_release'` only when unauthenticated).
- User updating own `users/{uid}` document to clear `ipDocId` or forge `registrationIp` -> DENIED (absent from `affectedKeys().hasOnly(...)`).
- Admin spoofing without verified email (`email_verified == false`) -> DENIED (`isAdmin()` requires UID match or `email_verified == true`).
