#!/usr/bin/env python3
"""Generate weekly credibility policy proposals using Databricks Agentic model serving.

This job:
1) Pulls policy + review context directly from Lakebase Postgres.
2) Calls a Databricks model serving endpoint with the policy prompt template.
3) Stores the generated candidate back into Lakebase Postgres.
"""

from __future__ import annotations

import argparse
import json
import os
import uuid
from datetime import datetime, timezone

import psycopg
from psycopg.rows import dict_row
from databricks.sdk import WorkspaceClient


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser()
    parser.add_argument("--model-endpoint", required=True)
    parser.add_argument("--lakebase-endpoint", default=os.getenv("LAKEBASE_ENDPOINT"))
    parser.add_argument("--lakebase-database", default=os.getenv("PGDATABASE", "databricks_postgres"))
    parser.add_argument("--lookback-weeks", type=int, default=8)
    parser.add_argument("--decision-runs", type=int, default=4)
    parser.add_argument("--prompt-path", default="docs/credibility-scoring/agent-proposal-prompt.md")
    parser.add_argument("--generated-by", default="weekly-agentic-policy-job")
    return parser.parse_args()


class ChatMessagePayload:
    def __init__(self, role: str, content: str):
        self.role = role
        self.content = content

    def as_dict(self) -> dict[str, str]:
        return {"role": self.role, "content": self.content}


def build_messages(prompt_template: str, context_payload: dict) -> list[ChatMessagePayload]:
    system_content = (
        "You are a Databricks policy analyst assistant. Follow the prompt instructions exactly. "
        "Return strict JSON only, with no markdown."
    )
    user_content = (
        f"{prompt_template}\n\n"
        "INPUT_CONTEXT_JSON:\n"
        f"{json.dumps(context_payload, default=str)}"
    )
    return [
        ChatMessagePayload("system", system_content),
        ChatMessagePayload("user", user_content),
    ]


def extract_json_text(response: dict) -> dict:
    choices = response.get("choices", [])
    if not choices:
        raise RuntimeError("Model response has no choices")
    message = choices[0].get("message", {})
    content = message.get("content")

    text_parts: list[str] = []
    if isinstance(content, str):
        text_parts.append(content)
    elif isinstance(content, list):
        for item in content:
            if isinstance(item, dict) and item.get("type") == "text" and isinstance(item.get("text"), str):
                text_parts.append(item["text"])

    if not text_parts:
        raise RuntimeError("Model response content is empty")

    raw_text = "\n".join(text_parts).strip()
    try:
        return json.loads(raw_text)
    except json.JSONDecodeError as exc:
        raise RuntimeError(f"Model did not return valid JSON: {raw_text[:400]}") from exc


def response_to_dict(response: object) -> dict:
    if isinstance(response, dict):
        return response
    as_dict = getattr(response, "as_dict", None)
    if callable(as_dict):
        return as_dict()
    raise RuntimeError(f"Unsupported model response type: {type(response).__name__}")


def resolve_lakebase_connection(client: WorkspaceClient, endpoint_path: str | None, database_name: str) -> dict:
    if not endpoint_path:
        raise RuntimeError(
            "Lakebase endpoint path is required. Pass --lakebase-endpoint or set LAKEBASE_ENDPOINT."
        )

    endpoint = client.postgres.get_endpoint(name=endpoint_path)
    host = endpoint.status.hosts.host
    token = client.postgres.generate_database_credential(endpoint=endpoint.name).token
    user = client.current_user.me().user_name

    return {
        "host": host,
        "database": database_name or getattr(endpoint.status, "postgres_database", None) or "databricks_postgres",
        "user": user,
        "password": token,
    }


def open_lakebase_connection(client: WorkspaceClient, endpoint_path: str | None, database_name: str):
    connection_info = resolve_lakebase_connection(client, endpoint_path, database_name)
    return psycopg.connect(
        host=connection_info["host"],
        dbname=connection_info["database"],
        user=connection_info["user"],
        password=connection_info["password"],
        sslmode="require",
    )


def normalize_proposal(model_payload: dict, base_policy_version: str) -> dict:
    proposal_id = model_payload.get("proposal_id") or f"proposal-{datetime.now(timezone.utc).strftime('%Y%m%d')}-{uuid.uuid4().hex[:8]}"
    proposed_policy_version = model_payload.get("proposed_policy_version") or f"{base_policy_version}-candidate-{datetime.now(timezone.utc).strftime('%Y%m%d')}"

    return {
        "proposal_id": proposal_id,
        "base_policy_version": model_payload.get("base_policy_version") or base_policy_version,
        "proposed_policy_version": proposed_policy_version,
        "change_summary": model_payload.get("change_summary") or "No summary provided",
        "rationale": model_payload.get("rationale") or "No rationale provided",
        "delta_payload": model_payload.get("delta_payload") or {},
        "expected_impact": model_payload.get("expected_impact") or {},
        "risk_notes": model_payload.get("risk_notes") or [],
        "status": "draft",
    }


def query_proposal_context(connection, lookback_weeks: int, decision_runs: int) -> dict:
    """Query Lakebase directly for proposal context (policy, review patterns, drift, decisions)."""

    def fetch_one(query: str, params: tuple = ()) -> dict | None:
        with connection.cursor(row_factory=dict_row) as cursor:
            cursor.execute(query, params)
            return cursor.fetchone()

    def fetch_all(query: str, params: tuple = ()) -> list[dict]:
        with connection.cursor(row_factory=dict_row) as cursor:
            cursor.execute(query, params)
            return list(cursor.fetchall())

    active_policy_row = fetch_one(
        """
        SELECT policy_version, status, policy_payload, created_at, approved_at
        FROM app.scoring_policy_versions
        WHERE is_active = TRUE
        ORDER BY approved_at DESC NULLS LAST, created_at DESC
        LIMIT 1
        """
    )

    active_policy_data = {}
    if active_policy_row:
        active_policy_data = {
            "policy_version": active_policy_row["policy_version"],
            "status": active_policy_row["status"],
            "policy_payload": json.loads(active_policy_row["policy_payload"]) if isinstance(active_policy_row["policy_payload"], str) else active_policy_row["policy_payload"],
            "created_at": active_policy_row["created_at"].isoformat() if active_policy_row["created_at"] else None,
            "approved_at": active_policy_row["approved_at"].isoformat() if active_policy_row["approved_at"] else None,
        }

    review_patterns = fetch_all(
        """
        SELECT capability, review_type, severity, note_count, avg_prior_score
        FROM app.v_review_error_patterns
        ORDER BY note_count DESC, capability ASC
        LIMIT 250
        """
    )

    review_patterns_list = [
        {
            "capability": row["capability"],
            "review_type": row["review_type"],
            "severity": row["severity"],
            "note_count": row["note_count"],
            "avg_prior_score": float(row["avg_prior_score"]) if row["avg_prior_score"] is not None else None,
        }
        for row in review_patterns
    ]

    scoring_drift = fetch_all(
        """
        SELECT capability, compared_records, avg_score_delta, band_change_rate
        FROM app.v_scoring_drift_by_capability
        ORDER BY capability ASC
        """
    )

    scoring_drift_list = [
        {
            "capability": row["capability"],
            "compared_records": row["compared_records"],
            "avg_score_delta": float(row["avg_score_delta"]) if row["avg_score_delta"] is not None else None,
            "band_change_rate": float(row["band_change_rate"]) if row["band_change_rate"] is not None else None,
        }
        for row in scoring_drift
    ]

    recent_notes = fetch_all(
        """
        SELECT
          facility_id, capability, reviewer_name, review_type, severity,
          note_text, suggested_action, prior_score, reviewer_expected_band, created_at
        FROM app.review_notes_fact
        WHERE created_at >= NOW() - (%s::int * INTERVAL '1 week')
        ORDER BY created_at DESC
        LIMIT 1000
        """,
        (lookback_weeks,),
    )

    recent_notes_list = [
        {
            "facility_id": row["facility_id"],
            "capability": row["capability"],
            "reviewer_name": row["reviewer_name"],
            "review_type": row["review_type"],
            "severity": row["severity"],
            "note_text": row["note_text"],
            "suggested_action": row["suggested_action"],
            "prior_score": row["prior_score"],
            "reviewer_expected_band": row["reviewer_expected_band"],
            "created_at": row["created_at"].isoformat() if row["created_at"] else None,
        }
        for row in recent_notes
    ]

    recent_decisions = fetch_all(
        """
        WITH last_runs AS (
          SELECT run_id
          FROM app.scoring_decisions_audit
          GROUP BY run_id
          ORDER BY run_id DESC
          LIMIT %s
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
        """,
        (decision_runs,),
    )

    recent_decisions_list = [
        {
            "run_id": row["run_id"],
            "capability": row["capability"],
            "assessment_count": row["assessment_count"],
            "avg_final_score": float(row["avg_final_score"]) if row["avg_final_score"] is not None else None,
            "highly_credible_share": float(row["highly_credible_share"]) if row["highly_credible_share"] is not None else None,
            "weak_evidence_share": float(row["weak_evidence_share"]) if row["weak_evidence_share"] is not None else None,
            "not_credible_share": float(row["not_credible_share"]) if row["not_credible_share"] is not None else None,
        }
        for row in recent_decisions
    ]

    return {
        "generatedAt": datetime.now(timezone.utc).isoformat(),
        "lookbackWeeks": lookback_weeks,
        "decisionRuns": decision_runs,
        "activePolicy": active_policy_data,
        "reviewPatterns": review_patterns_list,
        "scoringDrift": scoring_drift_list,
        "recentReviewNotes": recent_notes_list,
        "recentDecisions": recent_decisions_list,
    }


def write_proposal_to_lakebase(connection, proposal: dict) -> None:
    """Write generated proposal to app.policy_delta_proposals via Postgres."""

    proposal_id = proposal["proposal_id"]
    base_policy_version = proposal["base_policy_version"]
    proposed_policy_version = proposal["proposed_policy_version"]
    change_summary = proposal["change_summary"]
    rationale = proposal["rationale"]
    risk_notes_str = "\n".join(proposal.get("risk_notes", []))
    delta_payload_json = json.dumps(proposal.get("delta_payload", {}))
    expected_impact_json = json.dumps(proposal.get("expected_impact", {}))
    status = proposal.get("status", "draft")
    generated_by = proposal.get("generated_by", "weekly-agentic-policy-job")
    sql = """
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
    VALUES (
        %s,
        %s,
        %s,
        %s,
        %s,
        %s,
        %s,
        CAST(%s AS JSONB),
        CAST(%s AS JSONB),
        %s
    )
    ON CONFLICT (proposal_id) DO UPDATE SET
        change_summary = EXCLUDED.change_summary,
        rationale = EXCLUDED.rationale,
        risk_notes = EXCLUDED.risk_notes,
        delta_payload = EXCLUDED.delta_payload,
        backtest_payload = EXCLUDED.backtest_payload,
        status = EXCLUDED.status,
        reviewed_at = NULL,
        reviewer_name = NULL,
        reviewer_decision_note = NULL
    """

    with connection.cursor() as cursor:
        cursor.execute(
            sql,
            (
                proposal_id,
                base_policy_version,
                proposed_policy_version,
                generated_by,
                change_summary,
                rationale,
                risk_notes_str,
                delta_payload_json,
                expected_impact_json,
                status,
            ),
        )


def main() -> None:
    args = parse_args()

    if not os.path.exists(args.prompt_path):
        raise FileNotFoundError(f"Prompt file not found: {args.prompt_path}")

    with open(args.prompt_path, "r", encoding="utf-8") as f:
        prompt_template = f.read()

    client = WorkspaceClient()
    with open_lakebase_connection(client, args.lakebase_endpoint, args.lakebase_database) as connection:
        # Query context directly from Lakebase
        context_payload = query_proposal_context(connection, args.lookback_weeks, args.decision_runs)
        base_policy_version = (context_payload.get("activePolicy") or {}).get("policy_version") or "credibility-v1"

        # Call model serving endpoint
        response = client.serving_endpoints.query(
            name=args.model_endpoint,
            messages=build_messages(prompt_template, context_payload),
            temperature=0.1,
            max_tokens=2200,
        )

        # Parse model response and normalize proposal
        model_payload = extract_json_text(response_to_dict(response))
        proposal = normalize_proposal(model_payload, base_policy_version)
        proposal["generated_by"] = args.generated_by

        # Write proposal directly to Lakebase
        write_proposal_to_lakebase(connection, proposal)

    print(
        json.dumps(
            {
                "status": "ok",
                "proposal_id": proposal["proposal_id"],
                "base_policy_version": proposal["base_policy_version"],
                "proposed_policy_version": proposal["proposed_policy_version"],
                "model_endpoint": args.model_endpoint,
            }
        )
    )


if __name__ == "__main__":
    main()
