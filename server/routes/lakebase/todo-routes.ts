import { generatedIndiaSeed } from './generated-india-seed';
import { generatedIndiaSeedMetadata } from './generated-india-seed-metadata';
import { z } from 'zod';
import { Application } from 'express';

interface AppKitWithLakebase {
  lakebase: {
    query(text: string, params?: unknown[]): Promise<{ rows: Record<string, unknown>[] }>;
  };
  server: {
    extend(fn: (app: Application) => void): void;
  };
}

const signalValues = ['strong', 'partial', 'weak', 'none'] as const;
const signalLabels: Record<(typeof signalValues)[number], string> = {
  strong: 'Strong evidence',
  partial: 'Partial evidence',
  weak: 'Weak or suspicious evidence',
  none: 'No claim',
};

const CATALOG_SEED_VERSION = 'india-health-facilities-v9';

const CITY_NAME_OVERRIDES: Record<string, string> = {
  BANGALORE: 'Bengaluru',
  BENGALURU: 'Bengaluru',
  BELGAUM: 'Belagavi',
  BELGAVI: 'Belagavi',
  BELAGAVI: 'Belagavi',
  CALCUTTA: 'Kolkata',
  KOLKATA: 'Kolkata',
  BOMBAY: 'Mumbai',
  MUMBAI: 'Mumbai',
  MADRAS: 'Chennai',
  MADRASPATNAM: 'Chennai',
  CHENNAI: 'Chennai',
  TRIVANDRUM: 'Thiruvananthapuram',
  THIRUVANANTHAPURAM: 'Thiruvananthapuram',
  ALLAHABAD: 'Prayagraj',
  PRAYAGRAJ: 'Prayagraj',
  POONA: 'Pune',
  PUNE: 'Pune',
  BARODA: 'Vadodara',
  VADODARA: 'Vadodara',
  LUCKNOW: 'Lucknow',
  LAKHNAU: 'Lucknow',
  BHUBANESWAR: 'Bhubaneswar',
  BHUVANESHWAR: 'Bhubaneswar',
  SURAT: 'Surat',
  AHMEDABAD: 'Ahmedabad',
  JAIPUR: 'Jaipur',
  CHANDIGARH: 'Chandigarh',
  DELHI: 'Delhi',
  'NEW DELHI': 'Delhi',
  HYDERABAD: 'Hyderabad',
  SECUNDERABAD: 'Hyderabad',
  'BANGALORE RURAL': 'Bengaluru',
  'BANGALORE URBAN': 'Bengaluru',
};

const SETUP_SCHEMA_SQL = 'CREATE SCHEMA IF NOT EXISTS app';

// Credibility scoring framework — idempotent, runs on every startup.
const CREATE_SCORING_POLICY_VERSIONS_SQL = `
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
  CREATE UNIQUE INDEX IF NOT EXISTS uq_scoring_policy_single_active
    ON app.scoring_policy_versions ((is_active))
    WHERE is_active = TRUE;
`;

const CREATE_SCORING_FEATURES_SQL = `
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
`;

const CREATE_SCORING_DECISIONS_SQL = `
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
`;

const CREATE_REVIEW_NOTES_SQL = `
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
`;

const CREATE_POLICY_DELTA_PROPOSALS_SQL = `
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
`;

const CREATE_SCORING_VIEWS_SQL = `
  CREATE OR REPLACE VIEW app.v_credibility_score_v1 AS
  WITH calc AS (
    SELECT
      f.run_id, f.policy_version, f.facility_id, f.capability, f.alignment_score,
      CASE
        WHEN f.has_procedure_evidence THEN COALESCE(f.procedure_match_score, 0) * 0.7 + f.activity_score * 0.3
        WHEN NOT f.has_hard_evidence THEN LEAST(f.activity_score, 15)
        ELSE f.activity_score
      END AS evidence_score,
      f.equipment_score, f.staffing_score, f.operational_recency_score,
      f.contradiction_penalty, f.data_completeness_ratio, f.hard_evidence_count,
      f.activity_social_score, f.activity_follower_score, f.activity_recency_score,
      f.has_procedure_evidence, f.has_hard_evidence
    FROM app.scoring_features_snapshot f
  )
  SELECT
    c.run_id, c.policy_version, c.facility_id, c.capability, c.alignment_score,
    c.evidence_score, c.equipment_score, c.staffing_score, c.operational_recency_score,
    c.contradiction_penalty,
    GREATEST(0, LEAST(100, ROUND(c.alignment_score + c.evidence_score + c.equipment_score + c.staffing_score + c.operational_recency_score - c.contradiction_penalty)))::int AS final_score,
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
      'alignment_score', c.alignment_score, 'evidence_score', c.evidence_score,
      'equipment_score', c.equipment_score, 'staffing_score', c.staffing_score,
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

  CREATE OR REPLACE VIEW app.v_review_error_patterns AS
  SELECT capability, review_type, severity, COUNT(*) AS note_count, AVG(prior_score)::numeric(6,2) AS avg_prior_score
  FROM app.review_notes_fact
  GROUP BY capability, review_type, severity;

  CREATE OR REPLACE VIEW app.v_scoring_drift_by_capability AS
  WITH ordered_runs AS (SELECT DISTINCT run_id FROM app.scoring_decisions_audit ORDER BY run_id DESC LIMIT 2),
  ranked AS (SELECT run_id, ROW_NUMBER() OVER (ORDER BY run_id DESC) AS rn FROM ordered_runs),
  latest AS (SELECT * FROM app.scoring_decisions_audit d WHERE d.run_id = (SELECT run_id FROM ranked WHERE rn = 1)),
  prev   AS (SELECT * FROM app.scoring_decisions_audit d WHERE d.run_id = (SELECT run_id FROM ranked WHERE rn = 2))
  SELECT l.capability, COUNT(*) AS compared_records,
    AVG(l.final_score - p.final_score)::numeric(6,2) AS avg_score_delta,
    AVG(CASE WHEN l.score_band <> p.score_band THEN 1 ELSE 0 END)::numeric(6,4) AS band_change_rate
  FROM latest l JOIN prev p ON l.facility_id = p.facility_id AND l.capability = p.capability
  GROUP BY l.capability;
`;

const CREATE_FACILITIES_SQL = `
  CREATE TABLE IF NOT EXISTS app.facilities (
    id SERIAL PRIMARY KEY,
    name TEXT NOT NULL,
    city TEXT NOT NULL,
    state_code TEXT NOT NULL,
    region TEXT NOT NULL,
    facility_type TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (name, region)
  )
`;

const CREATE_ASSESSMENTS_SQL = `
  CREATE TABLE IF NOT EXISTS app.capability_assessments (
    id SERIAL PRIMARY KEY,
    facility_id INTEGER NOT NULL REFERENCES app.facilities(id) ON DELETE CASCADE,
    capability TEXT NOT NULL,
    evidence_signal TEXT NOT NULL CHECK (evidence_signal IN ('strong', 'partial', 'weak', 'none')),
    trust_score INTEGER NOT NULL CHECK (trust_score >= 0 AND trust_score <= 100),
    assessment_summary TEXT NOT NULL,
    override_signal TEXT CHECK (override_signal IN ('strong', 'partial', 'weak', 'none')),
    override_note TEXT,
    reviewer_name TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (facility_id, capability)
  )
`;

const CREATE_CITATIONS_SQL = `
  CREATE TABLE IF NOT EXISTS app.capability_citations (
    id SERIAL PRIMARY KEY,
    assessment_id INTEGER NOT NULL REFERENCES app.capability_assessments(id) ON DELETE CASCADE,
    source_title TEXT NOT NULL,
    source_type TEXT NOT NULL,
    source_excerpt TEXT NOT NULL,
    source_url TEXT,
    evidence_signal TEXT NOT NULL CHECK (evidence_signal IN ('strong', 'partial', 'weak', 'none')),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )
`;

const CREATE_SEED_METADATA_SQL = `
  CREATE TABLE IF NOT EXISTS app.seed_metadata (
    seed_name TEXT PRIMARY KEY,
    seed_version TEXT NOT NULL,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )
`;

const SET_UPDATED_AT_TRIGGER_SQL = `
  CREATE OR REPLACE FUNCTION app.set_updated_at()
  RETURNS TRIGGER AS $$
  BEGIN
    NEW.updated_at = NOW();
    RETURN NEW;
  END;
  $$ LANGUAGE plpgsql;

  DROP TRIGGER IF EXISTS capability_assessments_set_updated_at ON app.capability_assessments;

  CREATE TRIGGER capability_assessments_set_updated_at
  BEFORE UPDATE ON app.capability_assessments
  FOR EACH ROW
  EXECUTE FUNCTION app.set_updated_at();
`;

const countFacilitiesSql = 'SELECT COUNT(*)::int AS count FROM app.facilities';

const citationsSchema = z.object({
  sourceTitle: z.string().min(1),
  sourceType: z.string().min(1),
  sourceExcerpt: z.string().min(1),
  sourceUrl: z.string().url().nullable().optional(),
  evidenceSignal: z.enum(signalValues),
});

const createAssessmentBody = z.object({
  facilityName: z.string().min(1),
  city: z.string().min(1),
  stateCode: z.string().min(2).max(12),
  region: z.string().min(1),
  facilityType: z.string().min(1),
  capability: z.string().min(1),
  evidenceSignal: z.enum(signalValues),
  trustScore: z.number().int().min(0).max(100),
  assessmentSummary: z.string().min(1),
  overrideSignal: z.enum(signalValues).nullable().optional(),
  overrideNote: z.string().max(1000).nullable().optional(),
  reviewerName: z.string().max(120).nullable().optional(),
  citations: z.array(citationsSchema).default([]),
});

const updateAssessmentBody = z.object({
  evidenceSignal: z.enum(signalValues).optional(),
  trustScore: z.number().int().min(0).max(100).optional(),
  assessmentSummary: z.string().min(1).optional(),
  overrideSignal: z.enum(signalValues).nullable().optional(),
  overrideNote: z.string().max(1000).nullable().optional(),
  reviewerName: z.string().max(120).nullable().optional(),
});

const queryFiltersSchema = z.object({
  capability: z.string().min(1).optional(),
  region: z.string().min(1).optional(),
  stateCode: z.string().min(2).max(12).optional(),
  city: z.string().min(1).optional(),
  facilityId: z.coerce.number().int().positive().optional(),
});

type SignalValue = (typeof signalValues)[number];

type SeedAssessment = z.infer<typeof createAssessmentBody>;

const signalRank: Record<SignalValue, number> = {
  none: 0,
  weak: 1,
  partial: 2,
  strong: 3,
};

const policyProposalBody = z.object({
  proposalId: z.string().min(1),
  basePolicyVersion: z.string().min(1),
  proposedPolicyVersion: z.string().min(1),
  generatedBy: z.string().min(1).default('agent-ai-job'),
  changeSummary: z.string().min(1),
  rationale: z.string().min(1),
  deltaPayload: z.record(z.string(), z.unknown()),
  expectedImpact: z.record(z.string(), z.unknown()).optional(),
  riskNotes: z.array(z.string()).default([]),
  status: z.enum(['draft', 'backtested', 'approved', 'rejected', 'superseded']).default('draft'),
});

const proposalContextQuery = z.object({
  lookbackWeeks: z.coerce.number().int().min(1).max(52).default(8),
  decisionRuns: z.coerce.number().int().min(1).max(20).default(4),
});

type CatalogSeedRow = {
  facility_name: unknown;
  city: unknown;
  state_name: unknown;
  region: unknown;
  facility_type_id: unknown;
  operator_type: unknown;
  capability: unknown;
  trust_score: unknown;
  description: unknown;
  official_website: unknown;
  source_urls_json: unknown;
  doctor_count: unknown;
  bed_capacity: unknown;
  social_presence_count: unknown;
  recent_post_count: unknown;
  follower_count: unknown;
  fact_count: unknown;
  district: unknown;
  mapped_state: unknown;
  pincode: unknown;
  institutional_birth_5y_pct: unknown;
  insurance_coverage_pct: unknown;
  breast_exam_pct: unknown;
  oral_cancer_exam_pct: unknown;
  skilled_births_pct: unknown;
  underweight_pct: unknown;
  fully_vaccinated_pct: unknown;
};

const STATE_CODE_OVERRIDES: Record<string, string> = {
  'ANDAMAN & NICOBAR ISLANDS': 'AN',
  'ANDHRA PRADESH': 'AP',
  'ARUNACHAL PRADESH': 'AR',
  ASSAM: 'AS',
  BIHAR: 'BR',
  CHANDIGARH: 'CH',
  CHHATTISGARH: 'CG',
  DELHI: 'DL',
  GOA: 'GA',
  GUJARAT: 'GJ',
  HARYANA: 'HR',
  'HIMACHAL PRADESH': 'HP',
  'JAMMU & KASHMIR': 'JK',
  'JAMMU AND KASHMIR': 'JK',
  JHARKHAND: 'JH',
  KARNATAKA: 'KA',
  KERALA: 'KL',
  LADAKH: 'LA',
  'MADHYA PRADESH': 'MP',
  MAHARASHTRA: 'MH',
  MANIPUR: 'MN',
  MEGHALAYA: 'ML',
  MIZORAM: 'MZ',
  NAGALAND: 'NL',
  ODISHA: 'OD',
  PUDUCHERRY: 'PY',
  PUNJAB: 'PB',
  RAJASTHAN: 'RJ',
  SIKKIM: 'SK',
  'TAMIL NADU': 'TN',
  TELANGANA: 'TG',
  TRIPURA: 'TR',
  'UTTAR PRADESH': 'UP',
  UTTARAKHAND: 'UK',
  'WEST BENGAL': 'WB',
};

const STATE_CODE_TO_NAME: Record<string, string> = Object.entries(STATE_CODE_OVERRIDES).reduce(
  (accumulator, [stateName, stateCode]) => {
    if (!accumulator[stateCode]) {
      accumulator[stateCode] = stateName.toUpperCase();
    }
    return accumulator;
  },
  {} as Record<string, string>,
);

function normalizeStateCode(value: string) {
  const trimmed = value.trim();
  if (!trimmed) {
    return 'NA';
  }

  const codeInParens = trimmed.match(/\(([A-Za-z]{2})\)\s*$/);
  if (codeInParens) {
    return codeInParens[1].toUpperCase();
  }

  const upper = trimmed.toUpperCase();
  if (STATE_CODE_OVERRIDES[upper]) {
    return STATE_CODE_OVERRIDES[upper];
  }

  if (/^[A-Z]{2}$/.test(upper)) {
    return STATE_CODE_TO_NAME[upper] ? upper : 'NA';
  }

  const words = upper.split(/[^A-Z0-9]+/).filter(Boolean);
  if (words.length >= 2) {
    const derived = words.slice(0, 2).map((word) => word[0]).join('');
    return STATE_CODE_TO_NAME[derived] ? derived : 'NA';
  }

  return 'NA';
}

function resolveStateAliases(stateFilter?: string) {
  if (!stateFilter) {
    return null;
  }

  const trimmed = stateFilter.trim();
  if (!trimmed) {
    return null;
  }

  const code = normalizeStateCode(trimmed);
  const aliases = new Set<string>([code, trimmed.toUpperCase()]);
  const fullName = STATE_CODE_TO_NAME[code];
  if (fullName) {
    aliases.add(fullName);
  }

  return Array.from(aliases);
}

function normalizeCityName(value: string) {
  const trimmed = value.trim();
  if (!trimmed) {
    return 'Unknown';
  }

  const collapsed = trimmed.replace(/\s+/g, ' ').toUpperCase();
  return CITY_NAME_OVERRIDES[collapsed] ?? trimmed;
}

function resolveCityAliases(cityFilter?: string) {
  if (!cityFilter) {
    return null;
  }

  const trimmed = cityFilter.trim();
  if (!trimmed) {
    return null;
  }

  const normalized = normalizeCityName(trimmed);
  const aliases = new Set<string>([
    trimmed.toUpperCase(),
    normalized.toUpperCase(),
  ]);

  return Array.from(aliases);
}

function asString(value: unknown, fallback = '') {
  return typeof value === 'string' ? value.trim() : fallback;
}

function asNumber(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return value;
  }
  if (typeof value === 'string') {
    const match = value.match(/-?\d+(?:\.\d+)?/);
    if (match) {
      const parsed = Number.parseFloat(match[0]);
      return Number.isFinite(parsed) ? parsed : null;
    }
  }
  return null;
}

function asStringArray(value: unknown): string[] {
  if (!Array.isArray(value)) {
    return [];
  }
  return value
    .map((entry) => asString(entry))
    .filter((entry) => entry.length > 0);
}

function toTitleCase(value: string) {
  return value
    .split(/[\s_-]+/)
    .filter(Boolean)
    .map((segment) => segment.charAt(0).toUpperCase() + segment.slice(1).toLowerCase())
    .join(' ');
}

function resolveStateCode(stateName: string) {
  const normalized = stateName.trim().toUpperCase();
  if (STATE_CODE_OVERRIDES[normalized]) {
    return STATE_CODE_OVERRIDES[normalized];
  }

  const words = normalized.split(/[^A-Z0-9]+/).filter(Boolean);
  if (words.length >= 2) {
    return words.slice(0, 2).map((word) => word[0]).join('');
  }

  return normalized.slice(0, 2) || 'NA';
}

function normalizeUrl(rawUrl: unknown) {
  const value = asString(rawUrl);
  if (!value) {
    return null;
  }
  if (/^https?:\/\//i.test(value)) {
    return value;
  }
  if (/^[a-z0-9.-]+\.[a-z]{2,}(\/.*)?$/i.test(value)) {
    return `https://${value}`;
  }
  return null;
}

function facilityTypeLabel(facilityTypeId: string, operatorType: string) {
  const baseType = facilityTypeId ? toTitleCase(facilityTypeId) : 'Facility';
  if (!operatorType || operatorType === 'unknown') {
    return baseType;
  }
  return `${toTitleCase(operatorType)} ${baseType}`;
}

function signalFromTrustScore(trustScore: number): SignalValue {
  if (trustScore >= 85) {
    return 'strong';
  }
  if (trustScore >= 65) {
    return 'partial';
  }
  if (trustScore >= 40) {
    return 'weak';
  }
  return 'none';
}

function formatPercent(value: number | null) {
  return value === null ? 'n/a' : `${value.toFixed(1)}%`;
}

function pickFirstUrl(officialWebsite: unknown, sourceUrls: string[]) {
  return normalizeUrl(officialWebsite) ?? sourceUrls.map((entry) => normalizeUrl(entry)).find(Boolean) ?? null;
}

function buildAssessmentSummary(row: CatalogSeedRow, trustScore: number) {
  const facilityName = asString(row.facility_name, 'Unnamed facility');
  const capability = asString(row.capability, 'Capability');
  const district = asString(row.district);
  const mappedState = asString(row.mapped_state) || asString(row.state_name);
  const doctors = asNumber(row.doctor_count);
  const beds = asNumber(row.bed_capacity);
  const socialSignals = asNumber(row.social_presence_count) ?? 0;
  const metricSummary = capabilityMetricSnippet(row, capability);

  const facilitySignals = [
    doctors ? `${Math.round(doctors)} listed doctors` : null,
    beds ? `${Math.round(beds)} reported beds` : null,
    socialSignals > 0 ? `${socialSignals} distinct social channels` : null,
  ].filter(Boolean).join(', ');

  const geography = district && mappedState ? `${district}, ${mappedState}` : mappedState || district || 'the mapped catchment';
  const trustBand = signalLabels[signalFromTrustScore(trustScore)].toLowerCase();
  const contextBits = [facilitySignals, metricSummary].filter(Boolean).join('; ');

  return `${facilityName} is ranked for ${capability} using digital service signals and district context from ${geography}. Current evidence resolves to ${trustBand}${contextBits ? ` based on ${contextBits}.` : '.'}`;
}

function capabilityMetricSnippet(row: CatalogSeedRow, capability: string) {
  switch (capability) {
    case 'Emergency':
      return `district skilled birth attendance ${formatPercent(asNumber(row.skilled_births_pct))}`;
    case 'ICU':
      return `district insurance coverage ${formatPercent(asNumber(row.insurance_coverage_pct))}`;
    case 'NICU':
      return `district child vaccination completion ${formatPercent(asNumber(row.fully_vaccinated_pct))}`;
    case 'Maternity':
      return `district institutional births ${formatPercent(asNumber(row.institutional_birth_5y_pct))}`;
    case 'Oncology':
      return `district breast screening prevalence ${formatPercent(asNumber(row.breast_exam_pct))}`;
    default:
      return '';
  }
}

function buildCatalogCitations(row: CatalogSeedRow, evidenceSignal: SignalValue) {
  const facilityName = asString(row.facility_name, 'Unnamed facility');
  const capability = asString(row.capability, 'Capability');
  const description = asString(row.description);
  const district = asString(row.district);
  const mappedState = asString(row.mapped_state) || asString(row.state_name);
  const pincode = asString(row.pincode);
  const doctorCount = asNumber(row.doctor_count);
  const bedCapacity = asNumber(row.bed_capacity);
  const socialPresence = asNumber(row.social_presence_count) ?? 0;
  const sourceUrls = asStringArray(row.source_urls_json);
  const facilityUrl = pickFirstUrl(row.official_website, sourceUrls);
  const capabilitySignal = capabilityMetricSnippet(row, capability);

  const facilityExcerptParts = [
    description || `${facilityName} is represented in the shared facilities catalog.`,
    doctorCount ? `Listed staffing includes ${Math.round(doctorCount)} doctors.` : null,
    bedCapacity ? `Reported capacity is ${Math.round(bedCapacity)} beds.` : null,
    socialPresence > 0 ? `The profile has ${socialPresence} distinct social media signals.` : null,
  ].filter(Boolean);

  const districtExcerptParts = [
    district && mappedState ? `The pincode directory maps this facility to ${district}, ${mappedState}.` : null,
    capabilitySignal ? `NFHS-5 context shows ${capabilitySignal}.` : null,
    capability === 'Oncology' && asNumber(row.oral_cancer_exam_pct) !== null
      ? `Oral cancer screening prevalence is ${formatPercent(asNumber(row.oral_cancer_exam_pct))}.`
      : null,
    capability === 'NICU' && asNumber(row.underweight_pct) !== null
      ? `Underweight prevalence among children under five is ${formatPercent(asNumber(row.underweight_pct))}.`
      : null,
  ].filter(Boolean);

  const citations = [
    {
      sourceTitle: `${facilityName} facility profile`,
      sourceType: 'Virtue Foundation facilities catalog',
      sourceExcerpt: facilityExcerptParts.join(' '),
      sourceUrl: facilityUrl,
      evidenceSignal,
    },
  ];

  if (districtExcerptParts.length > 0) {
    citations.push({
      sourceTitle: district && mappedState
        ? `NFHS-5 and India Post context for ${district}, ${mappedState}`
        : 'District and postal context',
      sourceType: 'Joined district indicators',
      sourceExcerpt: districtExcerptParts.join(' '),
      sourceUrl: null,
      evidenceSignal,
    });
  }

  if (pincode) {
    citations.push({
      sourceTitle: `India Post pincode mapping ${pincode}`,
      sourceType: 'Pincode directory',
      sourceExcerpt: district && mappedState
        ? `Postal metadata ties pincode ${pincode} to ${district}, ${mappedState} for ${capability} review.`
        : `Postal metadata was used to map pincode ${pincode} into the review slice.`,
      sourceUrl: null,
      evidenceSignal: evidenceSignal === 'none' ? 'weak' : evidenceSignal,
    });
  }

  return citations;
}

function mapCatalogRowToSeedAssessment(row: CatalogSeedRow): SeedAssessment {
  const stateName = asString(row.state_name, 'Unknown');
  const trustScore = Math.max(0, Math.min(100, Math.round(asNumber(row.trust_score) ?? 40)));
  const evidenceSignal = signalFromTrustScore(trustScore);

  return {
    facilityName: asString(row.facility_name, 'Unnamed facility'),
    city: normalizeCityName(asString(row.city, 'Unknown')),
    stateCode: resolveStateCode(stateName),
    region: asString(row.region, 'Central'),
    facilityType: facilityTypeLabel(asString(row.facility_type_id, 'facility'), asString(row.operator_type, 'unknown')),
    capability: asString(row.capability, 'Capability'),
    evidenceSignal,
    trustScore,
    assessmentSummary: buildAssessmentSummary(row, trustScore),
    citations: buildCatalogCitations(row, evidenceSignal),
  };
}

function getGeneratedSeedAssessments() {
  if (generatedIndiaSeed.length === 0) {
    throw new Error('The generated India seed dataset is empty. Re-run scripts/generateCatalogSeed.mjs.');
  }

  return generatedIndiaSeed.map((row) => mapCatalogRowToSeedAssessment(row as CatalogSeedRow));
}

function toSignalValue(value: unknown): SignalValue {
  if (typeof value === 'string' && signalValues.includes(value as SignalValue)) {
    return value as SignalValue;
  }
  return 'none';
}

function inferReviewType(baseSignal: SignalValue, overrideSignal: SignalValue, noteText: string): 'false_positive' | 'false_negative' | 'score_too_high' | 'score_too_low' | 'data_gap' | 'other' {
  const note = noteText.toLowerCase();
  if (note.includes('data gap') || note.includes('missing') || note.includes('incomplete')) {
    return 'data_gap';
  }

  const delta = signalRank[overrideSignal] - signalRank[baseSignal];
  if (delta <= -2) {
    return 'false_positive';
  }
  if (delta >= 2) {
    return 'false_negative';
  }
  if (delta < 0) {
    return 'score_too_high';
  }
  if (delta > 0) {
    return 'score_too_low';
  }
  return 'other';
}

function inferSeverity(baseSignal: SignalValue, overrideSignal: SignalValue, noteText: string): 'low' | 'medium' | 'high' {
  const note = noteText.toLowerCase();
  const delta = Math.abs(signalRank[overrideSignal] - signalRank[baseSignal]);
  if (delta >= 2 || note.includes('critical') || note.includes('unsafe') || note.includes('urgent')) {
    return 'high';
  }
  if (delta === 1 || note.length > 180) {
    return 'medium';
  }
  return 'low';
}

function expectedBandFromSignal(signal: SignalValue) {
  if (signal === 'strong') {
    return 'highly_credible';
  }
  if (signal === 'partial') {
    return 'credible_minor_gaps';
  }
  if (signal === 'weak') {
    return 'weak_evidence';
  }
  return 'not_credible';
}

async function writeSeedMetadata(appkit: AppKitWithLakebase, seedVersion: string) {
  await appkit.lakebase.query(
    `
      INSERT INTO app.seed_metadata (seed_name, seed_version)
      VALUES ('facility_capability_catalog_seed', $1)
      ON CONFLICT (seed_name)
      DO UPDATE SET seed_version = EXCLUDED.seed_version, updated_at = NOW()
    `,
    [seedVersion],
  );
}

async function seedFromCatalog(appkit: AppKitWithLakebase, seedAssessments: SeedAssessment[]) {
  await appkit.lakebase.query('BEGIN');

  try {
    await appkit.lakebase.query('TRUNCATE TABLE app.capability_citations, app.capability_assessments, app.facilities RESTART IDENTITY CASCADE');

    for (const assessment of seedAssessments) {
      const facilityResult = await appkit.lakebase.query(
        `
          INSERT INTO app.facilities (name, city, state_code, region, facility_type)
          VALUES ($1, $2, $3, $4, $5)
          ON CONFLICT (name, region)
          DO UPDATE SET
            city = EXCLUDED.city,
            state_code = EXCLUDED.state_code,
            facility_type = EXCLUDED.facility_type
          RETURNING id
        `,
        [
          assessment.facilityName.trim(),
          assessment.city.trim(),
          assessment.stateCode.trim().toUpperCase(),
          assessment.region.trim(),
          assessment.facilityType.trim(),
        ],
      );

      const facilityId = Number(facilityResult.rows[0]?.id);
      const assessmentResult = await appkit.lakebase.query(
        `
          INSERT INTO app.capability_assessments (
            facility_id,
            capability,
            evidence_signal,
            trust_score,
            assessment_summary,
            override_signal,
            override_note,
            reviewer_name
          )
          VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
          ON CONFLICT (facility_id, capability)
          DO UPDATE SET
            evidence_signal = EXCLUDED.evidence_signal,
            trust_score = EXCLUDED.trust_score,
            assessment_summary = EXCLUDED.assessment_summary,
            override_signal = NULL,
            override_note = NULL,
            reviewer_name = NULL,
            updated_at = NOW()
          RETURNING id
        `,
        [
          facilityId,
          assessment.capability.trim(),
          assessment.evidenceSignal,
          assessment.trustScore,
          assessment.assessmentSummary.trim(),
          null,
          null,
          null,
        ],
      );

      const assessmentId = Number(assessmentResult.rows[0]?.id);
      for (const citation of assessment.citations) {
        await appkit.lakebase.query(
          `
            INSERT INTO app.capability_citations (
              assessment_id,
              source_title,
              source_type,
              source_excerpt,
              source_url,
              evidence_signal
            )
            VALUES ($1, $2, $3, $4, $5, $6)
          `,
          [
            assessmentId,
            citation.sourceTitle.trim(),
            citation.sourceType.trim(),
            citation.sourceExcerpt.trim(),
            citation.sourceUrl ?? null,
            citation.evidenceSignal,
          ],
        );
      }
    }

    await writeSeedMetadata(appkit, CATALOG_SEED_VERSION);
    await appkit.lakebase.query('COMMIT');
    console.log('[lakebase] Seeded review data from the Virtue Foundation catalog and district indicators');
  } catch (error) {
    await appkit.lakebase.query('ROLLBACK');
    throw error;
  }
}

async function initializeDatabase(appkit: AppKitWithLakebase) {
  await appkit.lakebase.query(SETUP_SCHEMA_SQL);
  await appkit.lakebase.query(CREATE_FACILITIES_SQL);
  await appkit.lakebase.query(CREATE_ASSESSMENTS_SQL);
  await appkit.lakebase.query(CREATE_CITATIONS_SQL);
  await appkit.lakebase.query(CREATE_SEED_METADATA_SQL);
  await appkit.lakebase.query(SET_UPDATED_AT_TRIGGER_SQL);

  // Credibility scoring framework — idempotent DDL
  await appkit.lakebase.query(CREATE_SCORING_POLICY_VERSIONS_SQL);
  await appkit.lakebase.query(CREATE_SCORING_FEATURES_SQL);
  await appkit.lakebase.query(CREATE_SCORING_DECISIONS_SQL);
  await appkit.lakebase.query(CREATE_REVIEW_NOTES_SQL);
  await appkit.lakebase.query(CREATE_POLICY_DELTA_PROPOSALS_SQL);
  await appkit.lakebase.query(CREATE_SCORING_VIEWS_SQL);

  // Seed active policy v1 if not present (step 2)
  await appkit.lakebase.query(`
    INSERT INTO app.scoring_policy_versions
      (policy_version, status, policy_payload, created_by, approved_by, approved_at, is_active)
    VALUES (
      'credibility-v1',
      'approved',
      '{
        "version": "1.0",
        "weights": {"alignment": 0.35, "evidence": 0.30, "equipment": 0.15, "staffing": 0.10, "operational_recency": 0.10},
        "evidence": {"activity_weight_no_procedure": 1.0, "activity_cap_no_hard_evidence": 15, "procedure_match_weight": 0.7, "activity_weight_with_procedure": 0.3},
        "thresholds": {"highly_credible": 85, "credible_minor_gaps": 70, "moderate_verify_manually": 50, "weak_evidence": 30},
        "confidence": {"high_completeness_min": 0.8, "high_penalty_max": 4, "high_hard_evidence_min": 2, "medium_completeness_min": 0.5, "medium_penalty_max": 10, "medium_hard_evidence_min": 1}
      }'::jsonb,
      'copilot-bootstrap',
      'praveen.bhat@honeywell.com',
      NOW(),
      TRUE
    )
    ON CONFLICT (policy_version) DO NOTHING
  `);
  console.log('[lakebase] Credibility scoring framework ready (credibility-v1 active)');

  const [countResult, seedResult] = await Promise.all([
    appkit.lakebase.query(countFacilitiesSql),
    appkit.lakebase.query(
      `
        SELECT seed_version
        FROM app.seed_metadata
        WHERE seed_name = 'facility_capability_catalog_seed'
      `,
    ),
  ]);

  const facilityCount = Number(countResult.rows[0]?.count ?? 0);
  const activeSeedVersion = asString(seedResult.rows[0]?.seed_version);

  if (facilityCount > 0 && activeSeedVersion === CATALOG_SEED_VERSION) {
    console.log('[lakebase] Catalog-backed India review data already present');
    return;
  }

  const seedAssessments = getGeneratedSeedAssessments();
  await seedFromCatalog(appkit, seedAssessments);
}

async function listAssessments(
  appkit: AppKitWithLakebase,
  capability?: string,
  region?: string,
  stateCode?: string,
  city?: string,
  facilityId?: number,
) {
  const stateAliases = resolveStateAliases(stateCode);
  const cityAliases = resolveCityAliases(city);
  const result = await appkit.lakebase.query(
    `
      WITH filtered AS (
        SELECT
          a.id,
          f.name AS facility_name,
          f.city,
          f.state_code,
          f.region,
          f.facility_type,
          a.capability,
          a.evidence_signal,
          COALESCE(a.override_signal, a.evidence_signal) AS effective_signal,
          a.trust_score,
          a.assessment_summary,
          a.override_signal,
          a.override_note,
          a.reviewer_name,
          a.updated_at,
          COUNT(c.id)::int AS citation_count
        FROM app.capability_assessments a
        JOIN app.facilities f ON f.id = a.facility_id
        LEFT JOIN app.capability_citations c ON c.assessment_id = a.id
        WHERE ($1::text IS NULL OR a.capability = $1)
          AND ($2::text IS NULL OR f.region = $2)
          AND ($3::text[] IS NULL OR upper(trim(f.state_code)) = ANY($3::text[]))
          AND ($4::text[] IS NULL OR upper(trim(f.city)) = ANY($4::text[]))
          AND ($5::int IS NULL OR f.id = $5)
        GROUP BY
          a.id,
          f.name,
          f.city,
          f.state_code,
          f.region,
          f.facility_type,
          a.capability,
          a.evidence_signal,
          a.override_signal,
          a.trust_score,
          a.assessment_summary,
          a.override_note,
          a.reviewer_name,
          a.updated_at
      )
      SELECT
        ROW_NUMBER() OVER (ORDER BY trust_score DESC, facility_name ASC)::int AS rank,
        id,
        facility_name,
        city,
        state_code,
        region,
        facility_type,
        capability,
        evidence_signal,
        effective_signal,
        trust_score,
        assessment_summary,
        override_signal,
        override_note,
        reviewer_name,
        updated_at,
        citation_count
      FROM filtered
      ORDER BY rank
    `,
    [capability ?? null, region ?? null, stateAliases, cityAliases, facilityId ?? null],
  );

  return result.rows.map((row) => ({
    id: Number(row.id),
    rank: Number(row.rank),
    facilityName: String(row.facility_name),
    city: normalizeCityName(String(row.city)),
    stateCode: normalizeStateCode(String(row.state_code)),
    region: String(row.region),
    facilityType: String(row.facility_type),
    capability: String(row.capability),
    evidenceSignal: String(row.evidence_signal),
    effectiveSignal: String(row.effective_signal),
    effectiveSignalLabel: signalLabels[String(row.effective_signal) as keyof typeof signalLabels],
    trustScore: Number(row.trust_score),
    assessmentSummary: String(row.assessment_summary),
    overrideSignal: row.override_signal ? String(row.override_signal) : null,
    overrideNote: row.override_note ? String(row.override_note) : null,
    reviewerName: row.reviewer_name ? String(row.reviewer_name) : null,
    updatedAt: String(row.updated_at),
    citationCount: Number(row.citation_count),
  }));
}

async function listFacilityOptions(
  appkit: AppKitWithLakebase,
  capability?: string,
  region?: string,
  stateCode?: string,
  city?: string,
) {
  const stateAliases = resolveStateAliases(stateCode);
  const cityAliases = resolveCityAliases(city);
  const result = await appkit.lakebase.query(
    `
      SELECT DISTINCT
        f.id,
        f.name AS facility_name,
        f.city,
        f.state_code,
        f.region
      FROM app.facilities f
      JOIN app.capability_assessments a ON a.facility_id = f.id
      WHERE ($1::text IS NULL OR a.capability = $1)
        AND ($2::text IS NULL OR f.region = $2)
        AND ($3::text[] IS NULL OR upper(trim(f.state_code)) = ANY($3::text[]))
        AND ($4::text[] IS NULL OR upper(trim(f.city)) = ANY($4::text[]))
      ORDER BY f.name ASC, f.state_code ASC, f.city ASC
    `,
    [capability ?? null, region ?? null, stateAliases, cityAliases],
  );

  return result.rows.map((row) => ({
    stateCode: normalizeStateCode(asString(row.state_code, 'NA')),
    id: Number(row.id),
    name: String(row.facility_name),
    city: normalizeCityName(String(row.city)),
    region: String(row.region),
    locationLabel: `${normalizeCityName(String(row.city))}, ${normalizeStateCode(asString(row.state_code, 'NA'))}`,
  }));
}

export async function setupFacilityCapabilityRoutes(appkit: AppKitWithLakebase) {
  try {
    await initializeDatabase(appkit);
  } catch (err) {
    console.warn('[lakebase] Database setup failed:', (err as Error).message);
    console.warn('[lakebase] Routes will be registered but may return errors');
    console.warn('[lakebase] Ensure the app can use a SQL warehouse and Lakebase permissions are configured.');
  }

  appkit.server.extend((app) => {
    app.get('/api/lakebase/meta', async (_req, res) => {
      try {
        const [capabilities, regions, totals] = await Promise.all([
          appkit.lakebase.query('SELECT DISTINCT capability FROM app.capability_assessments ORDER BY capability ASC'),
          appkit.lakebase.query('SELECT DISTINCT region FROM app.facilities ORDER BY region ASC'),
          appkit.lakebase.query('SELECT COUNT(*)::int AS facilities_in_view FROM app.facilities'),
        ]);

        const sourceTotalFacilities = Number(
          generatedIndiaSeedMetadata.source?.rowsAfterCuration ??
            generatedIndiaSeedMetadata.source?.rowsPassingQualityGate ??
            totals.rows[0]?.facilities_in_view ??
            0,
        );
        res.json({
          capabilities: capabilities.rows.map((row) => String(row.capability)),
          regions: regions.rows.map((row) => String(row.region)),
          totalFacilities: sourceTotalFacilities,
          totalFacilitiesInView: Number(totals.rows[0]?.facilities_in_view ?? 0),
        });
      } catch (err) {
        console.error('Failed to load Lakebase metadata:', err);
        res.status(500).json({ error: 'Failed to load Lakebase metadata' });
      }
    });

    app.get('/api/lakebase/assessments', async (req, res) => {
      try {
        const parsed = queryFiltersSchema.safeParse({
          capability: typeof req.query.capability === 'string' ? req.query.capability : undefined,
          region: typeof req.query.region === 'string' ? req.query.region : undefined,
          stateCode: typeof req.query.stateCode === 'string' ? req.query.stateCode : undefined,
          city: typeof req.query.city === 'string' ? req.query.city : undefined,
          facilityId: typeof req.query.facilityId === 'string' ? req.query.facilityId : undefined,
        });

        if (!parsed.success) {
          res.status(400).json({ error: 'Invalid filter values' });
          return;
        }

        const assessments = await listAssessments(
          appkit,
          parsed.data.capability,
          parsed.data.region === 'All regions' ? undefined : parsed.data.region,
          parsed.data.stateCode === 'All states' ? undefined : parsed.data.stateCode,
          parsed.data.city === 'All cities' ? undefined : parsed.data.city,
          parsed.data.facilityId,
        );
        res.json(assessments);
      } catch (err) {
        console.error('Failed to list assessments:', err);
        res.status(500).json({ error: 'Failed to list assessments' });
      }
    });

    app.get('/api/lakebase/facilities', async (req, res) => {
      try {
        const parsed = queryFiltersSchema.safeParse({
          capability: typeof req.query.capability === 'string' ? req.query.capability : undefined,
          region: typeof req.query.region === 'string' ? req.query.region : undefined,
          stateCode: typeof req.query.stateCode === 'string' ? req.query.stateCode : undefined,
          city: typeof req.query.city === 'string' ? req.query.city : undefined,
        });

        if (!parsed.success) {
          res.status(400).json({ error: 'Invalid filter values' });
          return;
        }

        const facilities = await listFacilityOptions(
          appkit,
          parsed.data.capability,
          parsed.data.region === 'All regions' ? undefined : parsed.data.region,
          parsed.data.stateCode === 'All states' ? undefined : parsed.data.stateCode,
          parsed.data.city === 'All cities' ? undefined : parsed.data.city,
        );
        res.json(facilities);
      } catch (err) {
        console.error('Failed to list facilities:', err);
        res.status(500).json({ error: 'Failed to list facilities' });
      }
    });

    app.get('/api/lakebase/assessments/:id', async (req, res) => {
      try {
        const id = Number.parseInt(req.params.id, 10);
        if (Number.isNaN(id)) {
          res.status(400).json({ error: 'Invalid assessment id' });
          return;
        }

        const result = await appkit.lakebase.query(
          `
            SELECT
              a.id,
              f.name AS facility_name,
              f.city,
              f.state_code,
              f.region,
              f.facility_type,
              a.capability,
              a.evidence_signal,
              a.trust_score,
              a.assessment_summary,
              a.override_signal,
              a.override_note,
              a.reviewer_name,
              a.updated_at
            FROM app.capability_assessments a
            JOIN app.facilities f ON f.id = a.facility_id
            WHERE a.id = $1
          `,
          [id],
        );

        if (result.rows.length === 0) {
          res.status(404).json({ error: 'Assessment not found' });
          return;
        }

        res.json(result.rows[0]);
      } catch (err) {
        console.error('Failed to load assessment:', err);
        res.status(500).json({ error: 'Failed to load assessment' });
      }
    });

    app.get('/api/lakebase/assessments/:id/citations', async (req, res) => {
      try {
        const id = Number.parseInt(req.params.id, 10);
        if (Number.isNaN(id)) {
          res.status(400).json({ error: 'Invalid assessment id' });
          return;
        }

        const result = await appkit.lakebase.query(
          `
            SELECT id, source_title, source_type, source_excerpt, source_url, evidence_signal
            FROM app.capability_citations
            WHERE assessment_id = $1
            ORDER BY id ASC
          `,
          [id],
        );

        res.json(
          result.rows.map((row) => ({
            id: Number(row.id),
            sourceTitle: String(row.source_title),
            sourceType: String(row.source_type),
            sourceExcerpt: String(row.source_excerpt),
            sourceUrl: row.source_url ? String(row.source_url) : null,
            evidenceSignal: String(row.evidence_signal),
            evidenceSignalLabel: signalLabels[String(row.evidence_signal) as keyof typeof signalLabels],
          })),
        );
      } catch (err) {
        console.error('Failed to load citations:', err);
        res.status(500).json({ error: 'Failed to load citations' });
      }
    });

    app.post('/api/lakebase/assessments', async (req, res) => {
      try {
        const parsed = createAssessmentBody.safeParse(req.body);
        if (!parsed.success) {
          res.status(400).json({ error: parsed.error.flatten() });
          return;
        }

        const body = parsed.data;
        const facilityResult = await appkit.lakebase.query(
          `
            INSERT INTO app.facilities (name, city, state_code, region, facility_type)
            VALUES ($1, $2, $3, $4, $5)
            ON CONFLICT (name, region)
            DO UPDATE SET
              city = EXCLUDED.city,
              state_code = EXCLUDED.state_code,
              facility_type = EXCLUDED.facility_type
            RETURNING id
          `,
          [
            body.facilityName.trim(),
            normalizeCityName(body.city),
            body.stateCode.trim().toUpperCase(),
            body.region.trim(),
            body.facilityType.trim(),
          ],
        );

        const facilityId = Number(facilityResult.rows[0]?.id);
        const assessmentResult = await appkit.lakebase.query(
          `
            INSERT INTO app.capability_assessments (
              facility_id,
              capability,
              evidence_signal,
              trust_score,
              assessment_summary,
              override_signal,
              override_note,
              reviewer_name
            )
            VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
            RETURNING id
          `,
          [
            facilityId,
            body.capability.trim(),
            body.evidenceSignal,
            body.trustScore,
            body.assessmentSummary.trim(),
            body.overrideSignal ?? null,
            body.overrideNote ?? null,
            body.reviewerName ?? null,
          ],
        );

        const assessmentId = Number(assessmentResult.rows[0]?.id);
        for (const citation of body.citations) {
          await appkit.lakebase.query(
            `
              INSERT INTO app.capability_citations (
                assessment_id,
                source_title,
                source_type,
                source_excerpt,
                source_url,
                evidence_signal
              )
              VALUES ($1, $2, $3, $4, $5, $6)
            `,
            [
              assessmentId,
              citation.sourceTitle.trim(),
              citation.sourceType.trim(),
              citation.sourceExcerpt.trim(),
              citation.sourceUrl ?? null,
              citation.evidenceSignal,
            ],
          );
        }

        const created = await listAssessments(appkit, body.capability.trim(), undefined);
        res.status(201).json(created.find((item) => item.id === assessmentId) ?? null);
      } catch (err) {
        console.error('Failed to create assessment:', err);
        res.status(500).json({ error: 'Failed to create assessment' });
      }
    });

    app.patch('/api/lakebase/assessments/:id', async (req, res) => {
      try {
        const id = Number.parseInt(req.params.id, 10);
        if (Number.isNaN(id)) {
          res.status(400).json({ error: 'Invalid assessment id' });
          return;
        }

        const parsed = updateAssessmentBody.safeParse(req.body);
        if (!parsed.success) {
          res.status(400).json({ error: parsed.error.flatten() });
          return;
        }

        const updates = Object.entries(parsed.data).filter(([, value]) => value !== undefined);
        if (updates.length === 0) {
          res.status(400).json({ error: 'No changes provided' });
          return;
        }

        const fieldMap: Record<string, string> = {
          evidenceSignal: 'evidence_signal',
          trustScore: 'trust_score',
          assessmentSummary: 'assessment_summary',
          overrideSignal: 'override_signal',
          overrideNote: 'override_note',
          reviewerName: 'reviewer_name',
        };

        const values: unknown[] = [];
        const setClauses = updates.map(([key, value], index) => {
          values.push(value ?? null);
          return `${fieldMap[key]} = $${index + 1}`;
        });
        values.push(id);

        await appkit.lakebase.query('BEGIN');

        try {
          const existing = await appkit.lakebase.query(
            `
              SELECT
                a.id,
                a.facility_id,
                a.capability,
                a.evidence_signal,
                a.override_signal,
                a.trust_score,
                a.reviewer_name
              FROM app.capability_assessments a
              WHERE a.id = $1
              FOR UPDATE
            `,
            [id],
          );

          if (existing.rows.length === 0) {
            await appkit.lakebase.query('ROLLBACK');
            res.status(404).json({ error: 'Assessment not found' });
            return;
          }

          const existingRow = existing.rows[0];
          const result = await appkit.lakebase.query(
            `
              UPDATE app.capability_assessments
              SET ${setClauses.join(', ')}
              WHERE id = $${values.length}
              RETURNING id, override_signal, override_note, reviewer_name
            `,
            values,
          );

          const updatedRow = result.rows[0];
          const explicitReviewUpdate = updates.some(([key]) => key === 'overrideSignal' || key === 'overrideNote' || key === 'reviewerName');
          const resolvedOverrideSignal = toSignalValue(
            updatedRow?.override_signal ?? existingRow.override_signal ?? existingRow.evidence_signal,
          );
          const baseSignal = toSignalValue(existingRow.evidence_signal);
          const noteText = String(updatedRow?.override_note ?? '').trim();
          const reviewerName = String(updatedRow?.reviewer_name ?? existingRow.reviewer_name ?? 'Planner override').trim();

          if (explicitReviewUpdate && (noteText.length > 0 || resolvedOverrideSignal !== baseSignal)) {
            const reviewType = inferReviewType(baseSignal, resolvedOverrideSignal, noteText);
            const severity = inferSeverity(baseSignal, resolvedOverrideSignal, noteText);
            const suggestedAction = resolvedOverrideSignal === baseSignal
              ? `Re-check evidence coverage for ${String(existingRow.capability)}`
              : `Adjust confidence from ${baseSignal} to ${resolvedOverrideSignal}`;

            await appkit.lakebase.query(
              `
                INSERT INTO app.review_notes_fact (
                  facility_id,
                  capability,
                  reviewer_name,
                  review_type,
                  severity,
                  note_text,
                  suggested_action,
                  prior_score,
                  reviewer_expected_band
                )
                VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
              `,
              [
                Number(existingRow.facility_id),
                String(existingRow.capability),
                reviewerName || 'Planner override',
                reviewType,
                severity,
                noteText || `Reviewer changed signal from ${baseSignal} to ${resolvedOverrideSignal}`,
                suggestedAction,
                Number(existingRow.trust_score),
                expectedBandFromSignal(resolvedOverrideSignal),
              ],
            );
          }

          const updated = await appkit.lakebase.query(
            `
              SELECT
                a.id,
                f.name AS facility_name,
                f.city,
                f.state_code,
                f.region,
                f.facility_type,
                a.capability,
                a.evidence_signal,
                COALESCE(a.override_signal, a.evidence_signal) AS effective_signal,
                a.trust_score,
                a.assessment_summary,
                a.override_signal,
                a.override_note,
                a.reviewer_name,
                a.updated_at,
                (
                  SELECT COUNT(*)::int
                  FROM app.capability_citations c
                  WHERE c.assessment_id = a.id
                ) AS citation_count
              FROM app.capability_assessments a
              JOIN app.facilities f ON f.id = a.facility_id
              WHERE a.id = $1
            `,
            [id],
          );

          await appkit.lakebase.query('COMMIT');

          const row = updated.rows[0];
          res.json({
            id: Number(row.id),
            facilityName: String(row.facility_name),
            city: String(row.city),
            stateCode: String(row.state_code),
            region: String(row.region),
            facilityType: String(row.facility_type),
            capability: String(row.capability),
            evidenceSignal: String(row.evidence_signal),
            effectiveSignal: String(row.effective_signal),
            effectiveSignalLabel: signalLabels[String(row.effective_signal) as keyof typeof signalLabels],
            trustScore: Number(row.trust_score),
            assessmentSummary: String(row.assessment_summary),
            overrideSignal: row.override_signal ? String(row.override_signal) : null,
            overrideNote: row.override_note ? String(row.override_note) : null,
            reviewerName: row.reviewer_name ? String(row.reviewer_name) : null,
            updatedAt: String(row.updated_at),
            citationCount: Number(row.citation_count),
          });
        } catch (txErr) {
          await appkit.lakebase.query('ROLLBACK');
          throw txErr;
        }
      } catch (err) {
        console.error('Failed to update assessment:', err);
        res.status(500).json({ error: 'Failed to update assessment' });
      }
    });

    app.post('/api/lakebase/credibility/policy-proposals', async (req, res) => {
      try {
        const parsed = policyProposalBody.safeParse(req.body);
        if (!parsed.success) {
          res.status(400).json({ error: parsed.error.flatten() });
          return;
        }

        const body = parsed.data;
        await appkit.lakebase.query(
          `
            INSERT INTO app.policy_delta_proposals (
              proposal_id,
              base_policy_version,
              proposed_policy_version,
              generated_by,
              change_summary,
              rationale,
              risk_notes,
              delta_payload,
              backtest_payload,
              status
            )
            VALUES ($1, $2, $3, $4, $5, $6, $7, $8::jsonb, $9::jsonb, $10)
            ON CONFLICT (proposal_id)
            DO UPDATE SET
              change_summary = EXCLUDED.change_summary,
              rationale = EXCLUDED.rationale,
              risk_notes = EXCLUDED.risk_notes,
              delta_payload = EXCLUDED.delta_payload,
              backtest_payload = EXCLUDED.backtest_payload,
              status = EXCLUDED.status,
              reviewed_at = NULL,
              reviewer_name = NULL,
              reviewer_decision_note = NULL
          `,
          [
            body.proposalId,
            body.basePolicyVersion,
            body.proposedPolicyVersion,
            body.generatedBy,
            body.changeSummary,
            body.rationale,
            body.riskNotes.join('\n'),
            JSON.stringify(body.deltaPayload),
            JSON.stringify(body.expectedImpact ?? {}),
            body.status,
          ],
        );

        res.status(201).json({ proposalId: body.proposalId, status: body.status });
      } catch (err) {
        console.error('Failed to write policy proposal:', err);
        res.status(500).json({ error: 'Failed to write policy proposal' });
      }
    });

    app.get('/api/lakebase/credibility/proposal-context', async (req, res) => {
      try {
        const parsed = proposalContextQuery.safeParse({
          lookbackWeeks: typeof req.query.lookbackWeeks === 'string' ? req.query.lookbackWeeks : undefined,
          decisionRuns: typeof req.query.decisionRuns === 'string' ? req.query.decisionRuns : undefined,
        });

        if (!parsed.success) {
          res.status(400).json({ error: parsed.error.flatten() });
          return;
        }

        const { lookbackWeeks, decisionRuns } = parsed.data;

        const [activePolicy, reviewPatterns, scoringDrift, recentNotes, recentDecisions] = await Promise.all([
          appkit.lakebase.query(
            `
              SELECT policy_version, status, policy_payload, created_at, approved_at
              FROM app.scoring_policy_versions
              WHERE is_active = TRUE
              ORDER BY approved_at DESC NULLS LAST, created_at DESC
              LIMIT 1
            `,
          ),
          appkit.lakebase.query(
            `
              SELECT capability, review_type, severity, note_count, avg_prior_score
              FROM app.v_review_error_patterns
              ORDER BY note_count DESC, capability ASC
              LIMIT 250
            `,
          ),
          appkit.lakebase.query(
            `
              SELECT capability, compared_records, avg_score_delta, band_change_rate
              FROM app.v_scoring_drift_by_capability
              ORDER BY capability ASC
            `,
          ),
          appkit.lakebase.query(
            `
              SELECT
                facility_id,
                capability,
                reviewer_name,
                review_type,
                severity,
                note_text,
                suggested_action,
                prior_score,
                reviewer_expected_band,
                created_at
              FROM app.review_notes_fact
              WHERE created_at >= NOW() - ($1::int * INTERVAL '1 week')
              ORDER BY created_at DESC
              LIMIT 1000
            `,
            [lookbackWeeks],
          ),
          appkit.lakebase.query(
            `
              WITH last_runs AS (
                SELECT run_id
                FROM app.scoring_decisions_audit
                GROUP BY run_id
                ORDER BY run_id DESC
                LIMIT $1
              )
              SELECT
                d.run_id,
                d.capability,
                COUNT(*)::int AS assessment_count,
                AVG(d.final_score)::numeric(8,2) AS avg_final_score,
                AVG(CASE WHEN d.score_band = 'highly_credible' THEN 1 ELSE 0 END)::numeric(8,4) AS highly_credible_share,
                AVG(CASE WHEN d.score_band = 'weak_evidence' THEN 1 ELSE 0 END)::numeric(8,4) AS weak_evidence_share,
                AVG(CASE WHEN d.score_band = 'not_credible' THEN 1 ELSE 0 END)::numeric(8,4) AS not_credible_share
              FROM app.scoring_decisions_audit d
              JOIN last_runs r ON r.run_id = d.run_id
              GROUP BY d.run_id, d.capability
              ORDER BY d.run_id DESC, d.capability ASC
            `,
            [decisionRuns],
          ),
        ]);

        res.json({
          generatedAt: new Date().toISOString(),
          lookbackWeeks,
          decisionRuns,
          activePolicy: activePolicy.rows[0] ?? null,
          reviewErrorPatterns: reviewPatterns.rows,
          scoringDrift: scoringDrift.rows,
          recentReviewNotes: recentNotes.rows,
          recentDecisionSummary: recentDecisions.rows,
        });
      } catch (err) {
        console.error('Failed to load proposal context:', err);
        res.status(500).json({ error: 'Failed to load proposal context' });
      }
    });

    app.delete('/api/lakebase/assessments/:id', async (req, res) => {
      try {
        const id = Number.parseInt(req.params.id, 10);
        if (Number.isNaN(id)) {
          res.status(400).json({ error: 'Invalid assessment id' });
          return;
        }

        const result = await appkit.lakebase.query(
          'DELETE FROM app.capability_assessments WHERE id = $1 RETURNING id',
          [id],
        );

        if (result.rows.length === 0) {
          res.status(404).json({ error: 'Assessment not found' });
          return;
        }

        res.status(204).send();
      } catch (err) {
        console.error('Failed to delete assessment:', err);
        res.status(500).json({ error: 'Failed to delete assessment' });
      }
    });
  });
}
