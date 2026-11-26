import { BUCKET_FIELDS } from '@tce/shared';
import { normalizeCode } from '../../schemas/common.js';
import { creditByExamKey, type ExtractedCreditByExam } from '../../schemas/creditByExam.js';
import { equivalencyKey, type ExtractedEquivalency } from '../../schemas/equivalency.js';
import { programKey, type ExtractedProgram, type RequirementGroup } from '../../schemas/program.js';
import { transferPolicyKey, type ExtractedTransferPolicy } from '../../schemas/transferPolicy.js';
import { verifyGeneric, type GenericOutcome } from './generic.js';
import type { PageTextIndex } from './quotes.js';

const CREDITS = { min: 0, max: 400 };

export function verifyProgram(
  p: ExtractedProgram,
  pages: Map<number, PageTextIndex>,
): GenericOutcome {
  if (!p.name?.trim())
    return { ok: false, reason: `Program without a name on page ${p.pageNumber}` };
  const groups: RequirementGroup[] = p.requirementGroups.map((g) => ({
    ...g,
    courses: g.courses.map(normalizeCode),
  }));
  const { fields } = verifyGeneric(
    {
      fields: BUCKET_FIELDS.program,
      values: { ...p, name: p.name.trim(), requirementGroups: groups },
      pageNumber: p.pageNumber,
      quote: p.quote,
      fieldQuotes: p.fieldQuotes,
      confidence: p.confidence,
      numeric: {
        totalCredits: CREDITS,
        minGPA: { min: 0, max: 5 },
        programResidencyCredits: CREDITS,
        upperDivisionCreditsMin: CREDITS,
        electiveCredits: CREDITS,
      },
    },
    pages,
  );
  return { ok: true, key: programKey(p.name, p.degreeType, p.concentration), fields };
}

export function verifyTransferPolicy(
  t: ExtractedTransferPolicy,
  pages: Map<number, PageTextIndex>,
): GenericOutcome {
  if (!t.summary?.trim() && !t.quote.trim()) {
    return { ok: false, reason: `Policy without a statement on page ${t.pageNumber}` };
  }
  const { fields } = verifyGeneric(
    {
      fields: BUCKET_FIELDS.transfer_policy,
      values: t,
      pageNumber: t.pageNumber,
      quote: t.quote,
      fieldQuotes: t.fieldQuotes,
      confidence: t.confidence,
      numeric: { numericValue: { min: 0, max: 10_000 } },
    },
    pages,
  );
  return { ok: true, key: transferPolicyKey(t.policyType, t.appliesTo), fields };
}

export function verifyCreditByExam(
  r: ExtractedCreditByExam,
  pages: Map<number, PageTextIndex>,
): GenericOutcome {
  const examName = r.examName?.trim() || null;
  const { fields } = verifyGeneric(
    {
      fields: BUCKET_FIELDS.credit_by_exam,
      values: { ...r, examName },
      pageNumber: r.pageNumber,
      quote: r.quote,
      fieldQuotes: r.fieldQuotes,
      confidence: r.confidence,
      numeric: { minScore: { min: 0, max: 1000 }, creditsAwarded: { min: 0, max: 120 } },
      codeFields: ['equivalentCourses'],
    },
    pages,
  );
  return {
    ok: true,
    key: creditByExamKey(r.examProgram, examName ?? 'general', r.minScore),
    fields,
  };
}

export function verifyEquivalency(
  e: ExtractedEquivalency,
  pages: Map<number, PageTextIndex>,
): GenericOutcome {
  if (!e.sendingCourseCode?.trim()) {
    return { ok: false, reason: `Equivalency without a sending course on page ${e.pageNumber}` };
  }
  const { fields } = verifyGeneric(
    {
      fields: BUCKET_FIELDS.equivalency,
      values: { ...e, sendingCourseCode: normalizeCode(e.sendingCourseCode) },
      pageNumber: e.pageNumber,
      quote: e.quote,
      fieldQuotes: e.fieldQuotes,
      confidence: e.confidence,
      numeric: { sendingCredits: { min: 0, max: 30 }, receivingCredits: { min: 0, max: 30 } },
      codeFields: ['receivingCourseCodes'],
    },
    pages,
  );
  return { ok: true, key: equivalencyKey(e.sendingInstitution, e.sendingCourseCode), fields };
}
