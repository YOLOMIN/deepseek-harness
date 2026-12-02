---
description: "Records a persistence type transition and its compatibility acknowledgement."
kind: persistence-change
---

# 2026-11-20-aiops-diagnosis-evaluation

English | [中文](2026-11-20-aiops-diagnosis-evaluation.zh.md)

## Summary

Adds human diagnosis accuracy evaluation and archival timestamps as non-message Session events.

## Table of Contents

- [Declaration](#declaration)
- [Compatibility](#compatibility)
- [Verification](#verification)
- [Dev Note](#dev-note)

<a id="declaration"></a>
## Declaration

```yaml persistence-change
schemaVersion: 1
id: 2026-11-20-aiops-diagnosis-evaluation
baseline: false
changes:
  - root: "event:aiops/diagnosis-archived"
    previous: null
    after: "5513ce34618f9757e56b8ddabe12257fed193643534a5081b115320b67946135"
    decision: same-version
  - root: "event:aiops/diagnosis-evaluation"
    previous: null
    after: "fcc31f98457f9d3821458dc61151a8bdc6e8aca878dd92e782f35488473ecce6"
    decision: same-version
```

<a id="compatibility"></a>
## Compatibility

Existing logs remain readable without either event. Current readers retain and replay both records without changing model-visible messages. Older readers whose event catalog lacks these required records refuse affected sessions rather than silently inventing evaluation state; deployment rollback must use a reader containing the new catalog. No existing event payload or header version changes are acknowledged by this record.

<a id="verification"></a>
## Verification

The log-controller suite passes 19 tests, including real Session replay, cold archive writer release, flush failure, repeated archival and full-corpus human accuracy aggregation. The complete related regression passes 133 tests across 8 files. The standard build passes all 9 gates; a real platform test session was evaluated, archived, and retained the same overview after service restart.

<a id="dev-note"></a>
## Dev Note

None.
