# ADR-0010: Enforce "no credit for both" pairs in the scheduling engine

- **Status:** Proposed (implemented; needs team review)
- **Date:** 2027-01-02
- **Replaces:** the credit-exclusion part of [ADR-0004](0004-proposed-class-standing-eligibility.md) point 5

## Context
ECO 325 and MKT 325 are one class under two codes ([ADR-0008](0008-spring-2027-planning-decisions-of-the-project-owner.md)). Each code has sections at 12:10 and 13:35, so the time-conflict check let a schedule hold both. With both as electives, the top suggestion contained both.

## Decision
- Each engine course carries `excludedCourseIds`. The solver, manual check, elective advice and elective suggestions all refuse a pair, whatever the times.
- `EngineMapper` fills it from the course's `CREDIT_EXCLUSION` conditions, so every schedule endpoint gets it.
- Only "No credit for both this course and ..." counts. "Cannot be taken with existing credit for ..." is about earlier semesters and is still only shown.

## Alternatives considered
| Option | Pros | Cons |
|---|---|---|
| Drop an excluded course before the solver (ADR-0004) | No engine change | With two excluded electives the backend has to pick one, without knowing which fits better |
| A new database view with the excluded course ID | No text parsing | Needs a change on the school server |

## Consequences
- The rule depends on the wording in `data/catalog-serving/V1__catalog_serving.sql`. Changing that sentence turns the rule off; `CreditExclusionsTest` holds the expected wording and `ServingCatalogIntegrationTest` checks the real data.
- It applies to every such pair in the catalog, not only ECO/MKT 325.
- It works only with `DB_CATALOG_SCHEMA=catalog_serving`, the one schema that has conditions.
