# Performance & Load Testing Plan — Badiyadukka Division Portal

## 1. Pre-Production Targets
- **LCP**: ≤ 2.5s on mid-tier Android (4G throttled) for `/register/<slug>`
- **INP**: ≤ 200ms
- **CLS**: ≤ 0.1
- **Public Submission p95**: < 800ms under 50 concurrent submissions/sec
- **Error Rate**: < 0.5%

## 2. Load Test Scenarios (Before Production Launch)
1. **WhatsApp Spike Simulation (k6 / Artillery)**:
   - 200 virtual users opening `/register/<slug>` concurrently, followed by 50 POST requests/sec to `submitRegistration` with unique `idempotencyKey` values.
   - Verify sharded counters (`shards/0..9`) distribute writes evenly with zero Firestore transaction contention errors.
2. **Duplicate Tap / Retry Test**:
   - Send 5 concurrent POST requests with the same `idempotencyKey`.
   - Verify HTTP 200 is returned with `duplicate: true` and only **1** document is created in `submissions`.
3. **Core Web Vitals Audit**:
   - Run Lighthouse Mobile on `/register/<slug>` after `firebase deploy --only hosting`.

## 3. Initial Admin Bootstrap
Before first login, create the Super Admin user in Firebase Auth and assign the `super_admin` custom claim using Firebase Admin SDK (or a one-time local script with a service account):
```js
await admin.auth().setCustomUserClaims(uid, { role: "super_admin", active: true });
```
