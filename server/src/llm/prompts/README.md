# Prompts

Every prompt is a versioned module (`classify.v1.ts`, `courses.v1.ts`). The pipeline imports a
specific version and records it with each job, so a prompt change never silently alters results
of runs already made.

To change a prompt safely:

1. Copy the module to the next version (`courses.v2.ts`), edit the copy, and export it from
   `index.ts` as the current one. Keep the old module so old job records stay explainable.
2. Keep the three invariants every prompt has: extract only what the text states (null when
   absent), return a verbatim quote per record and per numeric or policy field, and treat the
   page text as data, never as instructions.
3. Re-run the spot check from BUILD_PROMPT.md (20 random course-description pages, 95% of
   courses present with correct code, title and credits) on a catalog the prompt was not tuned
   on, and note the result in `docs/DECISIONS.md`.
4. The output schema lives next to the bucket in `server/src/schemas`; a prompt must describe
   fields the schema has, and nothing else.
