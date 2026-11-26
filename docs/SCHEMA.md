# Export format

`GET /api/institutions/:id/export` returns one JSON document for a workspace. The Export
screen builds the same URL; the file name is `<institution>-<catalog year>.json`, with
`-verified` appended when only verified records are included.

Query parameters:

| Parameter      | Values                                                        | Default     |
| -------------- | ------------------------------------------------------------- | ----------- |
| `verifiedOnly` | `1` to include only records whose review status is `verified` | everything  |
| `buckets`      | comma-separated bucket names (see below)                      | all buckets |

The shape is enforced by `exportDocumentSchema` in `shared/src/schemas/export.ts` (Zod), which
a consumer can import to validate a file. `schemaVersion` changes only when a consumer would
have to change; additions that keep old readers working do not bump it.

## Document

```jsonc
{
  "schemaVersion": "1.0",
  "exportedAt": "2026-11-20T08:31:52.515Z",
  "institution": {
    "id": "6aff23145a07dd6b2f810249",
    "name": "Demo State University",
    "catalogYear": "2026-2027",
    "termSystem": "semester", // "semester" | "quarter" | "other"
    "state": "TX", // two-letter code or null
  },
  "options": {
    "verifiedOnly": false,
    "buckets": ["course", "program", "transfer_policy", "credit_by_exam", "equivalency"],
  },
  "sources": [
    // every source in the workspace, so a record's provenance.sourceId can be resolved
    {
      "id": "6affb8f77cae5f3ad9e6f48e",
      "type": "pdf",
      "filename": "Catalog-88.pdf",
      "seedUrl": null,
      "pageCount": 968,
    },
    {
      "id": "6afff5773a917f96d39ccc24",
      "type": "url",
      "filename": null,
      "seedUrl": "https://www.example.edu/catalog/",
      "pageCount": 12,
    },
  ],
  "counts": {
    "course": 40,
    "program": 4,
    "transfer_policy": 7,
    "credit_by_exam": 5,
    "equivalency": 0,
  },
  "courses": [/* records */],
  "programs": [/* records */],
  "transferPolicies": [/* records */],
  "creditByExam": [/* records */],
  "equivalencies": [/* records */],
}
```

Bucket names map to array properties as follows.

| Bucket            | Array              |
| ----------------- | ------------------ |
| `course`          | `courses`          |
| `program`         | `programs`         |
| `transfer_policy` | `transferPolicies` |
| `credit_by_exam`  | `creditByExam`     |
| `equivalency`     | `equivalencies`    |

Deleted records are never exported. Arrays are sorted by `key`. A bucket left out of `buckets`
is present as an empty array with a count of 0.

## Record

Every record has the same envelope; `values` holds the bucket's fields (listed in
`BUCKET_FIELDS` in `shared/src/constants.ts`, with the field descriptions in
[BUILD_PROMPT.md](BUILD_PROMPT.md)). A field the source does not state is `null`.

```jsonc
{
  "id": "6afff6339307b3ea9fb1deae",
  "key": "MINOR IN BUSINESS LAW", // the dedupe key, unique per bucket and workspace
  "bucket": "program",
  "reviewStatus": "verified", // "unreviewed" | "in_review" | "verified"
  "origin": "extracted", // "extracted" | "manual" (added by hand, no AI value)
  "confidence": "high", // the lowest field confidence: "high" | "medium" | "low"
  "values": {
    "name": "Minor in Business Law",
    "degreeType": null,
    "awardLevel": "minor",
    "totalCredits": 27,
    "requirementGroups": [
      {
        "name": "Preparation for the Minor",
        "type": "all_of",
        "n": null,
        "courses": ["LAW 204"],
        "minGrade": null,
        "notes": "4.5 quarter units",
      },
    ],
    // ... every other field of the bucket
  },
  "fields": {
    "totalCredits": {
      "confidence": "high",
      "status": "verified", // "extracted" | "edited" | "verified"
      "provenance": [
        {
          "sourceId": "6affb8f77cae5f3ad9e6f48e",
          "page": 489,
          "url": null,
          "quote": "27 quarter units",
        },
        {
          "sourceId": "6afff5773a917f96d39ccc24",
          "page": 11,
          "url": "https://www.example.edu/programs/minor-business-law",
          "quote": "...",
        },
      ],
      "conflicts": [], // open disagreements between sources: { sourceId, page, value, quote }
    },
    "name": {
      "confidence": "high",
      "status": "edited",
      "extractedValue": "Minor in Bus. Law", // present only when the admin changed the model's value
      "provenance": [/* ... */],
      "conflicts": [],
    },
    // ... one entry per field in values
  },
  "createdAt": "2026-11-20T07:26:43.729Z",
  "updatedAt": "2026-11-20T08:09:52.101Z",
}
```

Provenance says where a value was read: `page` for a PDF page (1-based) or the crawl order of
a web page, `url` for a crawled page, and `quote` the text the model cited, which the verify
stage located on the page when it could. A value may carry several provenance entries when
more than one source stated it.

Course codes inside values (`crossListedWith`, `formerCodes`, `equivalentCourses`,
`receivingCourseCodes`, and `courses` in a requirement group) are plain strings; resolve them
against `courses[].key` in the same file.

## Validating a file

```ts
import { exportDocumentSchema } from '@tce/shared';
const doc = exportDocumentSchema.parse(JSON.parse(await fs.readFile('export.json', 'utf8')));
```

`server/src/e2e.test.ts` runs upload, extraction, review and export against the API and
validates both the full and the verified-only export with this schema.
