-- Credibility scoring framework for Lakebase (PostgreSQL)
-- Deterministic scoring + agentic proposal governance

CREATE SCHEMA IF NOT EXISTS app;

-- 1) Policy versions. Keep full policy payload for reproducibility.
CREATE TABLE IF NOT EXISTS app.scoring_policy_versions (
  policy_version TEXT PRIMARY KEY,
  status TEXT NOT NULL CHECK (status IN ('draft', 'candidate', 'approved', 'deprecated')),
  policy_payload JSONB NOT NULL,
  created_by TEXT NOT NULL,
  approved_by TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  approved_at TIMESTAMPTZ,
  is_active BOOLEAN NOT NULL DEFAULT FALSE
);

-- Enforce at most one active policy.
CREATE UNIQUE INDEX IF NOT EXISTS uq_scoring_policy_single_active
  ON app.scoring_policy_versions ((is_active))
  WHERE is_active = TRUE;

-- 2) Feature snapshot used by deterministic scoring.
-- One row per facility + capability + policy run.
CREATE TABLE IF NOT EXISTS app.scoring_features_snapshot (
  id BIGSERIAL PRIMARY KEY,
  run_id TEXT NOT NULL,
  policy_version TEXT NOT NULL REFERENCES app.scoring_policy_versions(policy_version),
  facility_id INTEGER NOT NULL REFERENCES app.facilities(id) ON DELETE CASCADE,
  capability TEXT NOT NULL,

  alignment_score NUMERIC(6,2) NOT NULL,
  procedure_match_score NUMERIC(6,2),

  social_post_count INTEGER,
  follower_count INTEGER,
  days_since_last_post INTEGER,

  activity_social_score NUMERIC(6,2) NOT NULL,
  activity_follower_score NUMERIC(6,2) NOT NULL,
  activity_recency_score NUMERIC(6,2) NOT NULL,
  activity_score NUMERIC(6,2) NOT NULL,

  equipment_score NUMERIC(6,2) NOT NULL,
  staffing_score NUMERIC(6,2) NOT NULL,
  operational_recency_score NUMERIC(6,2) NOT NULL,

  has_procedure_evidence BOOLEAN NOT NULL DEFAULT FALSE,
  has_hard_evidence BOOLEAN NOT NULL DEFAULT FALSE,
  contradiction_penalty NUMERIC(6,2) NOT NULL DEFAULT 0,

  data_completeness_ratio NUMERIC(6,4) NOT NULL,
  hard_evidence_count INTEGER NOT NULL DEFAULT 0,

  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (run_id, facility_id, capability)
);

CREATE INDEX IF NOT EXISTS idx_scoring_features_run ON app.scoring_features_snapshot(run_id);
CREATE INDEX IF NOT EXISTS idx_scoring_features_facility ON app.scoring_features_snapshot(facility_id);

-- 3) Deterministic output table with explainability fields.
CREATE TABLE IF NOT EXISTS app.scoring_decisions_audit (
  id BIGSERIAL PRIMARY KEY,
  run_id TEXT NOT NULL,
  policy_version TEXT NOT NULL REFERENCES app.scoring_policy_versions(policy_version),
  facility_id INTEGER NOT NULL REFERENCES app.facilities(id) ON DELETE CASCADE,
  capability TEXT NOT NULL,

  alignment_score NUMERIC(6,2) NOT NULL,
  evidence_score NUMERIC(6,2) NOT NULL,
  equipment_score NUMERIC(6,2) NOT NULL,
  staffing_score NUMERIC(6,2) NOT NULL,
  operational_recency_score NUMERIC(6,2) NOT NULL,
  contradiction_penalty NUMERIC(6,2) NOT NULL,

  final_score INTEGER NOT NULL CHECK (final_score BETWEEN 0 AND 100),
  score_band TEXT NOT NULL,
  evidence_confidence TEXT NOT NULL CHECK (evidence_confidence IN ('LOW', 'MEDIUM', 'HIGH')),

  explanation_json JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

  UNIQUE (run_id, facility_id, capability)
);

CREATE INDEX IF NOT EXISTS idx_scoring_decisions_run ON app.scoring_decisions_audit(run_id);
CREATE INDEX IF NOT EXISTS idx_scoring_decisions_capability ON app.scoring_decisions_audit(capability);

-- 4) Reviewer notes and outcomes (ground truth loop).
CREATE TABLE IF NOT EXISTS app.review_notes_fact (
  id BIGSERIAL PRIMARY KEY,
  facility_id INTEGER NOT NULL REFERENCES app.facilities(id) ON DELETE CASCADE,
  capability TEXT NOT NULL,
  reviewer_name TEXT NOT NULL,
  review_type TEXT NOT NULL CHECK (review_type IN ('false_positive', 'false_negative', 'score_too_high', 'score_too_low', 'data_gap', 'other')),
  severity TEXT NOT NULL CHECK (severity IN ('low', 'medium', 'high')),
  note_text TEXT NOT NULL,
  suggested_action TEXT,
  prior_score INTEGER,
  reviewer_expected_band TEXT,
  resolved BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 5) Agent-generated policy delta proposals.
CREATE TABLE IF NOT EXISTS app.policy_delta_proposals (
  id BIGSERIAL PRIMARY KEY,
  proposal_id TEXT UNIQUE NOT NULL,
  base_policy_version TEXT NOT NULL REFERENCES app.scoring_policy_versions(policy_version),
  proposed_policy_version TEXT NOT NULL,
  generated_by TEXT NOT NULL,

  change_summary TEXT NOT NULL,
  rationale TEXT NOT NULL,
  risk_notes TEXT,

  delta_payload JSONB NOT NULL,
  backtest_payload JSONB,

  status TEXT NOT NULL CHECK (status IN ('draft', 'backtested', 'approved', 'rejected', 'superseded')) DEFAULT 'draft',
  reviewer_name TEXT,
  reviewer_decision_note TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  reviewed_at TIMESTAMPTZ
);

-- 6) View for deterministic score computation from feature snapshots.
-- This view assumes policy-v1 formula:
-- evidence =
--   if has_procedure_evidence: 0.7 * procedure_match_score + 0.3 * activity_score
--   else activity_score with cap=15 if no hard evidence
CREATE OR REPLACE VIEW app.v_credibility_score_v1 AS
WITH calc AS (
  SELECT
    f.run_id,
    f.policy_version,
    f.facility_id,
    f.capability,
    f.alignment_score,
    CASE
      WHEN f.has_procedure_evidence THEN COALESCE(f.procedure_match_score, 0) * 0.7 + f.activity_score * 0.3
      WHEN NOT f.has_hard_evidence THEN LEAST(f.activity_score, 15)
      ELSE f.activity_score
    END AS evidence_score,
    f.equipment_score,
    f.staffing_score,
    f.operational_recency_score,
    f.contradiction_penalty,
    f.data_completeness_ratio,
    f.hard_evidence_count,
    f.activity_social_score,
    f.activity_follower_score,
    f.activity_recency_score,
    f.has_procedure_evidence,
    f.has_hard_evidence
  FROM app.scoring_features_snapshot f
)
SELECT
  c.run_id,
  c.policy_version,
  c.facility_id,
  c.capability,
  c.alignment_score,
  c.evidence_score,
  c.equipment_score,
  c.staffing_score,
  c.operational_recency_score,
  c.contradiction_penalty,
  GREATEST(0, LEAST(100,
    ROUND(c.alignment_score + c.evidence_score + c.equipment_score + c.staffing_score + c.operational_recency_score - c.contradiction_penalty)
  ))::int AS final_score,
  CASE
    WHEN (c.alignment_score + c.evidence_score + c.equipment_score + c.staffing_score + c.operational_recency_score - c.contradiction_penalty) >= 85 THEN 'highly_credible'
    WHEN (c.alignment_score + c.evidence_score + c.equipment_score + c.staffing_score + c.operational_recency_score - c.contradiction_penalty) >= 70 THEN 'credible_minor_gaps'
    WHEN (c.alignment_score + c.evidence_score + c.equipment_score + c.staffing_score + c.operational_recency_score - c.contradiction_penalty) >= 50 THEN 'moderate_verify_manually'
    WHEN (c.alignment_score + c.evidence_score + c.equipment_score + c.staffing_score + c.operational_recency_score - c.contradiction_penalty) >= 30 THEN 'weak_evidence'
    ELSE 'not_credible'
  END AS score_band,
  CASE
    WHEN c.data_completeness_ratio >= 0.8 AND c.contradiction_penalty <= 4 AND c.hard_evidence_count >= 2 THEN 'HIGH'
    WHEN c.data_completeness_ratio >= 0.5 AND c.contradiction_penalty <= 10 AND c.hard_evidence_count >= 1 THEN 'MEDIUM'
    ELSE 'LOW'
  END AS evidence_confidence,
  jsonb_build_object(
    'alignment_score', c.alignment_score,
    'evidence_score', c.evidence_score,
    'equipment_score', c.equipment_score,
    'staffing_score', c.staffing_score,
    'operational_recency_score', c.operational_recency_score,
    'contradiction_penalty', c.contradiction_penalty,
    'activity_social_score', c.activity_social_score,
    'activity_follower_score', c.activity_follower_score,
    'activity_recency_score', c.activity_recency_score,
    'has_procedure_evidence', c.has_procedure_evidence,
    'has_hard_evidence', c.has_hard_evidence,
    'data_completeness_ratio', c.data_completeness_ratio,
    'hard_evidence_count', c.hard_evidence_count
  ) AS explanation_json
FROM calc c;

-- 7) Materialize scores into audit table for a run.
-- Replace :run_id with your actual run id before executing.
-- Example:
--   WITH p AS (SELECT '2026-06-16T00:00:00Z'::text AS run_id)
--   INSERT ...

-- 8) Helper view for agentic analysis from reviewer notes.
CREATE OR REPLACE VIEW app.v_review_error_patterns AS
SELECT
  capability,
  review_type,
  severity,
  COUNT(*) AS note_count,
  AVG(prior_score)::numeric(6,2) AS avg_prior_score
FROM app.review_notes_fact
GROUP BY capability, review_type, severity;

-- 9) Drift tracking view.
CREATE OR REPLACE VIEW app.v_scoring_drift_by_capability AS
WITH ordered_runs AS (
  SELECT DISTINCT run_id
  FROM app.scoring_decisions_audit
  ORDER BY run_id DESC
  LIMIT 2
),
ranked AS (
  SELECT run_id, ROW_NUMBER() OVER (ORDER BY run_id DESC) AS rn
  FROM ordered_runs
),
latest AS (
  SELECT * FROM app.scoring_decisions_audit d
  WHERE d.run_id = (SELECT run_id FROM ranked WHERE rn = 1)
),
prev AS (
  SELECT * FROM app.scoring_decisions_audit d
  WHERE d.run_id = (SELECT run_id FROM ranked WHERE rn = 2)
)
SELECT
  l.capability,
  COUNT(*) AS compared_records,
  AVG(l.final_score - p.final_score)::numeric(6,2) AS avg_score_delta,
  AVG(CASE WHEN l.score_band <> p.score_band THEN 1 ELSE 0 END)::numeric(6,4) AS band_change_rate
FROM latest l
JOIN prev p
  ON l.facility_id = p.facility_id
 AND l.capability = p.capability
GROUP BY l.capability;
