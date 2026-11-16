# Preserve streaming and conditional download HTTP semantics

Parent: ../map.md
Type: implementation
Status: done
Assignee: implement_streaming_fixes
Blocked by: 10
Spec: ../spec.md

## Work

Remove body buffering from metadata-only request logging so upload/download bytes stream without whole-package retention. Preserve query redaction and summaries. HEAD must retain the GET representation length; stale If-Range must ignore even an unsatisfiable Range and return full 200.

## Verification seams

Approved public HTTP/filter pipeline: bytes are observable before the filter chain finishes, HEAD returns Content-Length without bytes, and stale If-Range returns exact full representation. Retain existing request logging redaction regressions.

## Evidence

Red: real RequestLoggingFilter withheld flushed bytes until chain completion; download HEAD failed expected Content-Length 1024 (actual absent in MockMvc).

Red: stale If-Range plus bytes=5000- returned 416 for a 1024-byte object instead of full 200.

Green: `./mvnw.cmd -pl skillhub-app -am test -Dtest=RequestLoggingFilterTest,SoftwareDownloadControllerTest,SoftwareRangeParserTest -Dsurefire.failIfNoSpecifiedTests=false -DargLine=-Xmx512m -DforkCount=1` passed 24 tests (zero failures/errors/skips). Maven heap capped at 512 MiB. Full HTTP tests include the real logging filter, exact bytes, HEAD length, matching/stale validators, 206/416, and existing authentication/governance failures. Metadata logging and OAuth query redaction remain covered. No schema change.

This focused regression proves HTTP behavior and immediate byte forwarding; real 5 GiB / 20-download acceptance remains part of integration validation.
