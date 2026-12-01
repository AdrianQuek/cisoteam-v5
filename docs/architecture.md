# CISOTeam v4.0 — Architecture & Module Responsibility Matrix

## Visual & Logical Architecture

```
+-------------------+     +--------------------------------------+     +-------------------+
|                   |     |             SPECTRABlue              |     |                   |
|   CISOTeam GRC    |     |  (Defensive Telemetry, Detections,   |     |   SPECTRAPurple   |
|  Assets · Risks   |<--->|   Alerts, Triage, Threat Hunting)    |<--->|  Campaigns · Gaps |
| Controls · ISO    |     +------------------+-------------------+     | Remediations ·    |
| Incidents · SCF   |                        ^                         | Retests · Reports |
|                   |                        | (Governed API &         |                   |
|                   |                        |  Shared Evidence)       |                   |
|                   |     +------------------+-------------------+     |                   |
|                   |     |             SPECTRARed               |     |                   |
|                   |<--->|  Engagements · Scenarios · Findings  |<--->|                   |
|                   |     |   -> [Independent Policy & Gate] ->  |     |                   |
|                   |     |   -> [Isolated SIL / Fixture Runner] |     |                   |
+---------+---------+     +------------------+-------------------+     +---------+---------+
          |                                  |                                   |
          +----------------------------------+-----------------------------------+
                                             v
        +--------------------------------------------------------------------------+
        |        SHARED EVIDENCE, BITEMPORAL PROVENANCE & KNOWLEDGE GRAPH          |
        |   SQLite (WAL + Foreign Keys + Online Backup) + Hashed Evidence Blobs    |
        +--------------------------------------------------------------------------+
                                             ^
        +------------------------------------+-------------------------------------+
        |  UNIFIED IDENTITY, RBAC & AUDIT   |  LOCAL AI GATEWAY (oMLX / Qwen 3.8)  |
        |  Argon2id/scrypt · TOTP · Sessions |  Read-scoped RAG · No Cloud Fallback |
        +------------------------------------+-------------------------------------+
```

## Module Responsibility Matrix

| Module | Owns (Authoritative System of Record) | Consumes via Shared Contracts | Prohibitions |
|---|---|---|---|
| **CISOTeam GRC** | Assets, Risks, SCF/Framework Controls, Compliance Assessments, Official Incidents, ISO 27001/42001 Programmes & Controlled Documents, Executive Assurance | Blue alert promotions, Red findings, Purple assurance reports, Shared Evidence | Must not auto-approve risk rating changes without governed human decision |
| **SPECTRABlue** | Telemetry Sources & Events, Detection Rules & Versions, Detection Evaluations, Security Alerts & Triage, Threat Hunts, Defensive Baselines | GRC Assets & Controls, Red synthetic telemetry streams | Must not duplicate canonical GRC Incidents (promotes via explicit workflow) |
| **SPECTRARed** | Engagements, Scopes, Rules of Engagement, Scenarios, Policy Decisions, Test Runs, Safety Invariants, Adversarial Findings | GRC Assets & Controls, Isolated SIL/Fixture Runner | Default-deny execution; no network discovery, exploits, arbitrary shell, or physical actuation |
| **SPECTRAPurple** | Purple Campaigns, Red–Blue Correlations, Detection Validation Results, Remediation Plans, Mitigations, Retests, Assurance Reviews | Red Test Runs & Findings, Blue Detections & Alerts, GRC Controls & Risks | Must not duplicate Red/Blue/GRC underlying tables; coordinates via persistent IDs |
| **Shared Evidence & Graph** | Bitemporal Evidence Revisions (valid-from/to + recorded-at), Cryptographic Hashes, Tamper Checks, Candidate Claims, Human Decisions, Graph Nodes & Versioned Edges | All modules | Never silently overwrite evidence; always apply current RBAC to historical queries |
| **Local AI Gateway** | oMLX Provider Config, Model Discovery, Streaming, Context Budgeting, Concurrency Queue, Chat Sessions, Grounded Citations | Permission-filtered read-only retrieval across permitted records | Never bypass RBAC, run SQL, approve tests, execute commands, or invent evidence |
| **Learning (RSI-0..9)** | Source Observatory, Practitioner Feedback, Institutional Memory Lessons, Nightly Jobs, Dream Engine Evaluations, Improvement Revisions | Shared Evidence, Local AI Gateway | Cannot modify app code, permissions, executors, or signed decisions; RSI-9 training disabled |
