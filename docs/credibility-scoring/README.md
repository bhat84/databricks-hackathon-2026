# Credibility Scoring Framework and Agentic Refinement

This package defines a production-ready trust scoring framework for the question:

- Does the facility actually do what it claims to be doing?

The implementation is split into:

1. A deterministic scoring engine (auditable SQL).
2. A policy configuration layer (versioned, reviewable).
3. An agentic proposal layer that learns from reviewer notes but never auto-deploys policy changes.

## Files

- `scoring-policy.v1.yaml`:
  - Human-readable policy with weights, thresholds, caps, gates, and penalties.
- `policy.schema.json`:
  - JSON schema validation for policy files.
- `agent-proposal-prompt.md`:
  - Prompt template for Databricks Agent AI to propose policy updates from reviewer notes.
- `approval-checklist.md`:
  - Mandatory checks before policy promotion.
- `../../sql/credibility_scoring_framework.sql`:
  - Lakebase SQL DDL and views for deterministic scoring plus governance tables.

## Design Principles

- Deterministic scoring in SQL.
- Explainability at component level.
- Distinguish score from confidence.
- Guardrails against social-signal gaming.
- Human approval for any policy version change.

## Score Model

Base components:

- Capability-specialty alignment: 0-25
- Procedure or activity evidence: 0-30
- Equipment match: 0-20
- Staffing adequacy: 0-15
- Operational recency: 0-10
- Contradiction penalty: 0 to 20 (subtracted)

Formula:

- final_score = clamp(0, 100, A + E + Q + S + R - P)

Confidence output is separate from score:

- HIGH, MEDIUM, LOW based on data completeness, source reliability, and contradictions.

## Why Agent AI is Useful Here

Databricks Agent AI should be used to:

- Convert reviewer free-text notes into structured error types.
- Propose policy deltas (weights, thresholds, gates, penalties).
- Produce impact summaries from backtests.
- Draft rationale for review board approval.

Databricks Agent AI should not:

- Directly overwrite scoring policy in production.
- Bypass approval and canary checks.

## Recommended Workflow

1. Deterministic scorer runs and stores explainable components.
2. Reviewers add notes and optional score overrides.
3. Agent AI analyzes notes and proposes policy deltas.
4. Proposal is backtested and compared with baseline.
5. Human approves or rejects.
6. Approved policy becomes active policy version.

## Initial Rollout

1. Apply `sql/credibility_scoring_framework.sql` in Lakebase.
2. Seed `app.scoring_policy_versions` with `scoring-policy.v1.yaml`.
3. Start writing reviewer notes into `app.review_notes_fact`.
4. Run daily scoring materialization and weekly proposal generation.
5. Promote only after checklist pass.
