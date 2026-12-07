# NASIR AI Security Specification & Dirty Dozen Payloads

## Data Invariants
1. A `UserProfile` at `/users/{userId}` can only be created by the verified owner (`uid == request.auth.uid`), with `plan == 'free'` (never self-upgraded to `premium`), and `createdAt == request.time`.
2. Every subcollection under `/users/{userId}` (`conversations`, `messages`, `memories`, `files`, `meetings`, `searchHistory`, `studioProjects`) must verify `userId == request.auth.uid` and `isValidId(...)` on document IDs, with `exists(/databases/$(database)/documents/users/$(userId))` on create.
3. A `ChatMessage` must verify that its parent `Conversation` exists via `get()` and belongs to `request.auth.uid`, and `conversationId == convId`.
4. A `MeetingNote` cannot be created unless `consentConfirmed == true`.
5. `AbuseReport` can be created by signed-in users with `status == 'open'` and `reporterId == request.auth.uid`, and can only be read, listed, updated, or deleted by verified admins (`isAdmin()`).
6. `SystemConfig` can only be written by verified admins (`isAdmin()`).
7. Admin identity requires `request.auth.token.email_verified == true` alongside the authorized email `fahmida564656@gmail.com` or an existing `/admins/$(request.auth.uid)` record.

## The "Dirty Dozen" Payloads (All Must Return PERMISSION_DENIED)
1. **Self-Upgrade Plan on Create**: `POST /users/{uid}` with `{ ..., plan: "premium" }` -> Denied (`plan == 'free'` enforced on create).
2. **Self-Upgrade Plan on Update**: `PATCH /users/{uid}` with `{ plan: "premium", updatedAt: serverTimestamp() }` by non-admin -> Denied (`affectedKeys` excludes `plan`).
3. **Ghost Field Shadow Write**: `POST /users/{uid}/memories/{id}` with `{ ..., isAdmin: true }` -> Denied (`keys().hasOnly(...)`).
4. **Cross-User Read/List**: User B calls `list /users/{userA}/conversations` -> Denied (`userId == request.auth.uid`).
5. **Owner Spoofing**: User A creates `/users/{userA}/memories/{id}` with `{ userId: userB }` -> Denied (`data.userId == request.auth.uid`).
6. **ID Poisoning**: Creating `/users/{uid}/conversations/invalid$id..` -> Denied (`isValidId` regex fails).
7. **Unverified Email Spoofing**: Request with `email: "fahmida564656@gmail.com"` and `email_verified: false` -> Denied (`email_verified == true` required).
8. **Backdated Timestamp**: Creating `/users/{uid}/conversations/{id}` with `createdAt: "2020-01-01T00:00:00Z"` -> Denied (`createdAt == request.time`).
9. **Unconsented Meeting Note**: Creating `/users/{uid}/meetings/{id}` with `consentConfirmed: false` -> Denied (`consentConfirmed == true` enforced).
10. **Oversized Array Injection**: Creating `ChatMessage` with `attachmentNames` of 50 elements -> Denied (`size() <= 10` enforced).
11. **Abuse Report Status Forgery**: User A creates `/abuseReports/{id}` with `status: "resolved"` -> Denied (`status == 'open'` on create).
12. **Non-Admin Feature Flag Tampering**: Non-admin writes `/systemConfig/features` -> Denied (`isAdmin()` required).
