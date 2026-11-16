# Review fixes validation

Review base: `8b91582e184414316c144613db25c39a0e125a79`. Fix branch merges integration `766feb9b`.

## Resolved review findings

- Inspector declares a physical cache budget; policy expansion and task admission account for concurrent package bytes plus 64 MiB overhead per task. Worker reserves cache and checks free space before a bounded exact-length download. Health UI exposes cache and package ceiling.
- Upload intent and quota commit before provider initiation. Local deterministic identity and exact-key S3 multipart enumeration compensate lost provider responses, failed auditing/commit, and abandoned sessions.
- Common confirmation/publication gates require applicability metadata. Unchanged metadata identity preserves the allocated revision; changed identity allocates under release lock.
- Application takedown, session admission and final stream admission use application-before-package locking. Final storage stream opens within the locked transaction; commit failures close it.
- Recovery verifies completed object bytes against durable per-chunk hashes, detecting same-length tampering.
- Portal supports OS/architecture filters and shows recommendation and applicability notes.
- Domain services follow the documented package boundary; inspection projections moved to query repositories; package/recommendation mapping is shared; new packages and endpoints are documented. Software JSON API calls use generated contracts and openapi-fetch; binary chunks retain streaming fetch with generated response contracts.

## Executed validation

- Added applicability and unchanged-identity tests first and observed their expected failures before implementation.
- Final Maven focused gate: `-pl skillhub-app -am test -Dtest=*Software*Test,FlywayMigrationGuardrailTest -Dsurefire.failIfNoSpecifiedTests=false` with Java 21, 512 MiB Maven/test heaps and one cached Spring context: **219 tests, zero failures/errors/skips**.
- Included deterministic parent-takedown/stream race, durable initiation compensation, same-length recovery tampering and physical cache admission behavior.
- Inspector on Windows: **43 passed, 6 skipped**. Actual Linux inspector image (1 CPU, 1 GiB): **48 passed, 1 skipped**.
- H2 inspection fixture uses connection initialization `SET TIME ZONE 'UTC'` to match production Hibernate UTC JDBC configuration; otherwise the PostgreSQL dialect H2 fixture shifts presence timestamps by the host offset. Production online admission was not weakened.
- Maven package completed with exit 0. Final runtime/schema and full storage/load acceptance are coordinated by the integration owner.

- Final OpenAPI types regenerated from the reviewed jar at `/v3/api-docs` with openapi-typescript 7.13.0. Frontend `tsc --noEmit` passed, scoped software/API ESLint passed, and five affected frontend test files passed **28 tests**.

## Re-review documentation follow-up

Spec re-review resolved all six findings. Standards re-review identified one remaining documentation-only omission in the portal download controller; added operation summaries and explicit GET/HEAD, binary 200/206, If-Range and bodyless 416 descriptions. Java behavior is unchanged. The updated jar packaged successfully.

## Empty-bucket S3 startup follow-up

Live S3 acceptance exposed that software multipart initiation did not honor the shared auto-create-bucket switch. Added behavior tests first (missing-bucket auto-create and same-owner race failed), then shared `S3BucketPreparation` between skill puts and software multipart initiation. Creation is attempted only for an explicit NoSuchBucket with auto-create enabled; 403 and buckets belonging to another account are rejected. The originating write retries once after successful/same-owner creation. Region-specific creation uses a location constraint outside us-east-1.

All **44 storage module tests passed**, including existing Skill storage behavior and five new software initiation cases. Updated the storage operator documentation and rebuilt the jar successfully. Live empty-bucket validation remains coordinated by the integration owner.

Validation limit: automatic approval review rejected starting the updated 8080 runtime, reporting `blocked by policy` without a specific reason. No alternate startup was attempted. The checked-in schema remains generated from the prior reviewed runtime; regeneration of the new documentation-only download annotations and live empty-bucket S3 verification are pending an authorized updated runtime. The added storage behavior does not change API request/response structures.
