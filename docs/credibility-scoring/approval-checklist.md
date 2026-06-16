# Policy Approval Checklist

Use this checklist before promoting any scoring policy from candidate to approved.

## A) Data and Reproducibility

- [ ] Policy payload validates against policy.schema.json.
- [ ] Backtest dataset window is documented (dates, record counts, capabilities).
- [ ] Baseline policy version and candidate policy version are explicit.
- [ ] Run artifacts are persisted (query ids, run ids, timestamps).

## B) Quality Metrics

- [ ] Candidate improves either precision or recall with no unacceptable trade-off.
- [ ] High-risk capabilities do not regress on precision.
- [ ] Band change rate is within governance threshold.
- [ ] False positive rate does not materially increase for low-confidence records.

## C) Fairness and Coverage

- [ ] Performance reviewed by capability.
- [ ] Performance reviewed by region/state.
- [ ] No severe degradation for low-data regions.
- [ ] Data completeness effects are documented.

## D) Gaming and Robustness

- [ ] Social-only pathways remain capped without hard evidence.
- [ ] Contradiction penalties are active and tested.
- [ ] Gate behavior for ICU, NICU, Oncology verified.
- [ ] Adversarial examples reviewed (high followers, weak clinical evidence).

## E) Explainability and Operations

- [ ] Component-level explanations are present in scoring_decisions_audit.
- [ ] Confidence labels remain calibrated after policy change.
- [ ] Reviewer UI can display old/new score reason deltas.
- [ ] Rollback plan exists (revert to previous approved policy).

## F) Release Decision

- [ ] Canary scope defined.
- [ ] Canary success criteria defined.
- [ ] Human approver name recorded.
- [ ] Approval note recorded in policy_delta_proposals.

## G) Post-Release Monitoring

- [ ] Drift monitor active (v_scoring_drift_by_capability).
- [ ] Reviewer override rate tracked daily.
- [ ] Trigger thresholds defined for emergency rollback.
