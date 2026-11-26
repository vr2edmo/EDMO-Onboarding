import type { ZodType } from 'zod';
import type { Bucket } from '@tce/shared';
import {
  CREDIT_BY_EXAM_PROMPT_VERSION,
  CREDIT_BY_EXAM_SYSTEM,
  EQUIVALENCIES_PROMPT_VERSION,
  EQUIVALENCIES_SYSTEM,
  PROGRAMS_PROMPT_VERSION,
  PROGRAMS_SYSTEM,
  TRANSFER_POLICIES_PROMPT_VERSION,
  TRANSFER_POLICIES_SYSTEM,
} from '../../llm/prompts/index.js';
import { creditByExamExtractionSchema } from '../../schemas/creditByExam.js';
import { equivalencyExtractionSchema } from '../../schemas/equivalency.js';
import { programExtractionSchema } from '../../schemas/program.js';
import { transferPolicyExtractionSchema } from '../../schemas/transferPolicy.js';
import type { GenericOutcome } from '../verify/generic.js';
import {
  verifyCreditByExam,
  verifyEquivalency,
  verifyProgram,
  verifyTransferPolicy,
} from '../verify/buckets.js';
import type { PageTextIndex } from '../verify/quotes.js';

/** Everything the generic chunk runner needs to extract one bucket. */
export interface BucketConfig<TOut, TItem> {
  bucket: Bucket;
  schemaName: string;
  promptVersion: string;
  system: string;
  schema: ZodType<TOut>;
  items: (out: TOut) => TItem[];
  /** The item's stated page; clamped to the chunk before verification. */
  pageOf: (item: TItem) => number;
  setPage: (item: TItem, page: number) => void;
  verify: (item: TItem, pages: Map<number, PageTextIndex>) => GenericOutcome;
}

function config<TOut, TItem>(c: BucketConfig<TOut, TItem>): BucketConfig<TOut, TItem> {
  return c;
}

export const BUCKET_CONFIGS = {
  program: config({
    bucket: 'program',
    schemaName: 'programs',
    promptVersion: PROGRAMS_PROMPT_VERSION,
    system: PROGRAMS_SYSTEM,
    schema: programExtractionSchema,
    items: (o) => o.programs,
    pageOf: (p) => p.pageNumber,
    setPage: (p, n) => {
      p.pageNumber = n;
    },
    verify: verifyProgram,
  }),
  transfer_policy: config({
    bucket: 'transfer_policy',
    schemaName: 'transfer_policies',
    promptVersion: TRANSFER_POLICIES_PROMPT_VERSION,
    system: TRANSFER_POLICIES_SYSTEM,
    schema: transferPolicyExtractionSchema,
    items: (o) => o.policies,
    pageOf: (p) => p.pageNumber,
    setPage: (p, n) => {
      p.pageNumber = n;
    },
    verify: verifyTransferPolicy,
  }),
  credit_by_exam: config({
    bucket: 'credit_by_exam',
    schemaName: 'credit_by_exam',
    promptVersion: CREDIT_BY_EXAM_PROMPT_VERSION,
    system: CREDIT_BY_EXAM_SYSTEM,
    schema: creditByExamExtractionSchema,
    items: (o) => o.rows,
    pageOf: (r) => r.pageNumber,
    setPage: (r, n) => {
      r.pageNumber = n;
    },
    verify: verifyCreditByExam,
  }),
  equivalency: config({
    bucket: 'equivalency',
    schemaName: 'equivalencies',
    promptVersion: EQUIVALENCIES_PROMPT_VERSION,
    system: EQUIVALENCIES_SYSTEM,
    schema: equivalencyExtractionSchema,
    items: (o) => o.equivalencies,
    pageOf: (e) => e.pageNumber,
    setPage: (e, n) => {
      e.pageNumber = n;
    },
    verify: verifyEquivalency,
  }),
} as const;

export type ConfiguredBucket = keyof typeof BUCKET_CONFIGS;
