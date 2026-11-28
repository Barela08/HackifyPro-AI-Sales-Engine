# HackifyPro AI Sales Engine — Security Specification

## 1. Data Invariants
1. **Identity & Ownership**: Every workspace document (`businesses`, `leads`, `leadResearch`, `generatedMessages`, `messagePreparationJobs`, `searchHistory`, `searchJobs`, `usageMetrics`, `customers`, `conversations`, `websiteAudits`, `followUpTasks`, `followUps`, `quotations`, `auditLogs`, etc.) MUST store `ownerId == request.auth.uid` on creation and preserve `ownerId` and `createdAt` as immutable fields across updates.
2. **No Self-Assigned Privilege Escalation**: Non-master users creating their `/users/{userId}` document are restricted to `role == 'Sales Agent'` and `status == 'active'`. Only verified `Master Admin` (`nbmodapk@gmail.com`) or `Admin` users can modify `role`, `status`, or `/integrations/*`.
3. **Email Verification Mandate**: Every read and write operation requires `request.auth != null && request.auth.token.email_verified == true`.
4. **Server Timestamp Integrity**: `createdAt == request.time` on `create` and `updatedAt == request.time` on `update` across all collections.
5. **Immutable Audit Trail & Suppression Guard**: `auditLogs` documents are append-only (`update` and `delete` strictly denied). `suppressionList` records cannot be updated by any user and can only be deleted by an Admin, preventing agents from removing opt-outs.
6. **Terminal Lead Locking**: Leads in terminal status (`Won`, `Opted out`, `Do Not Contact`) cannot be mutated by non-admin agents.
7. **Manual Score Override Auditability**: Manual score adjustments require a `manualScoreReason` and record an immutable audit trail entry.
8. **Volumetric Bounds & ID Hardening**: All document IDs match `^[a-zA-Z0-9_\-]+$` (`<= 128` chars), and every string/number field enforces explicit `.size()` or numeric range constraints.
9. **Server-Side API Secrets Only**: `GEMINI_API_KEY`, `TAVILY_API_KEY`, `OPENAI_API_KEY`, `GOOGLE_PLACES_API_KEY`, and `SERPER_API_KEY` remain strictly in server environment variables and never appear in Firestore documents, frontend code, or client responses.
