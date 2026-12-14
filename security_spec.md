# CBT Online Security Specification

## Data Invariants
1. Students cannot access `/questions`, `/narratives`, `/exam_admin_secrets`, or `/students` collections directly.
2. Students cannot list `/exam_tokens` or `/student_auth`; only single-document `get` by cryptographic SHA-256 hash ID is allowed.
3. Students cannot list `/exams` where `isActive == false`.
4. Students cannot create an `exam_sessions` document with `ownerUid != request.auth.uid`, `violationCount != 0`, or `status != 'in_progress'`.
5. Once an `exam_sessions` document reaches a terminal/locked state (`locked_violation` or `finished`), only an admin (`isAdmin()`) can modify or reset it.
6. Students can never decrement `violationCount` on an `exam_sessions` document.
7. Every string field enforces strict `.size()` bounds; every array enforces `.size()` bounds; timestamps require `== request.time` on create/update.
8. Only `email_verified == true` Google accounts can read or write data; only bootstrapped admin (`informatika.smp@mdc.sch.id`) or registered `/admins/{uid}` documents hold admin privileges.

## Dirty Dozen Adversarial Payloads (Must Return PERMISSION_DENIED)
1. Unauthenticated read on `/exams/exam_1` -> DENIED (`request.auth == null`).
2. Spoofed admin email with `email_verified: false` attempting write on `/exams/exam_1` -> DENIED.
3. Student attempting `list` on `/students` -> DENIED (PII isolation).
4. Student attempting `list` on `/exam_tokens` -> DENIED (prevents token scraping).
5. Student attempting `list` on `/student_auth` -> DENIED (prevents credential enumeration).
6. Student attempting `get` on `/questions/q_1` -> DENIED (answer keys protected).
7. Student creating `/exam_sessions/s_1` with `ownerUid: "other-uid"` -> DENIED (identity spoofing).
8. Student creating `/exam_sessions/s_1` with extra ghost field `isBypassed: true` -> DENIED (`hasOnly` key guard).
9. Student updating `/exam_sessions/s_1` while `status == 'locked_violation'` -> DENIED (terminal state lock).
10. Student updating `/exam_sessions/s_1` to decrement `violationCount` from `2` to `0` -> DENIED.
11. Student creating `/exam_sessions/s_1` with `examId` longer than 128 chars or invalid regex -> DENIED (`isValidId`).
12. Student attempting `update` on `/admins/uid` to self-promote -> DENIED.
