import { Schema, model, type HydratedDocument, type Types } from 'mongoose';
import {
  ONBOARDING_STATUSES,
  TERM_SYSTEMS,
  type Institution as InstitutionDto,
  type OnboardingStatus,
  type TermSystem,
} from '@tce/shared';

export interface InstitutionContactFields {
  name: string;
  email: string;
  title: string | null;
}

/** What a person set on one checklist step; the rest of the step is computed from the data. */
export interface ChecklistStepFields {
  ownerId: Types.ObjectId | null;
  ownerName: string | null;
  dueDate: string | null;
  blockedReason: string | null;
  completedBy: Types.ObjectId | null;
  completedByName: string | null;
  completedAt: Date | null;
  /** The last time EDMO was told this step is stuck, so the reminder is not daily. */
  stuckNotifiedAt: Date | null;
}

export interface GoLiveCheckFields {
  at: Date;
  byId: Types.ObjectId;
  byName: string;
  ok: boolean;
  results: {
    productKey: string;
    productName: string;
    ok: boolean;
    samples: number;
    processed: number;
    message: string;
  }[];
}

export interface InstitutionFields {
  name: string;
  catalogYear: string;
  termSystem: TermSystem;
  state: string | null;
  contacts: InstitutionContactFields[];
  onboarding: {
    status: OnboardingStatus;
    liveAt: Date | null;
    liveBy: Types.ObjectId | null;
    liveByName: string | null;
    goLiveCheck: GoLiveCheckFields | null;
    /** Keyed by step (see ONBOARDING_STEPS). */
    steps: Record<string, ChecklistStepFields>;
  };
  /** Created by the demo seed; `npm run seed:demo` removes and recreates these. */
  demo: boolean;
  createdBy: Types.ObjectId | null;
  createdAt: Date;
  updatedAt: Date;
}

export type InstitutionDoc = HydratedDocument<InstitutionFields>;

const contactSchema = new Schema<InstitutionContactFields>(
  {
    name: { type: String, required: true, trim: true, maxlength: 120 },
    email: { type: String, required: true, trim: true, lowercase: true },
    title: { type: String, default: null, trim: true },
  },
  { _id: false },
);

const institutionSchema = new Schema<InstitutionFields>(
  {
    name: { type: String, required: true, trim: true, maxlength: 200 },
    catalogYear: { type: String, required: true, trim: true },
    termSystem: { type: String, enum: TERM_SYSTEMS, required: true },
    state: { type: String, default: null, trim: true, uppercase: true },
    contacts: { type: [contactSchema], default: [] },
    onboarding: {
      status: { type: String, enum: ONBOARDING_STATUSES, default: 'onboarding' },
      liveAt: { type: Date, default: null },
      liveBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
      liveByName: { type: String, default: null },
      goLiveCheck: { type: Schema.Types.Mixed, default: null },
      steps: { type: Schema.Types.Mixed, default: {} },
    },
    demo: { type: Boolean, default: false },
    createdBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
  },
  { timestamps: true, collection: 'institutions', minimize: false },
);

institutionSchema.index({ name: 1 });
institutionSchema.index({ 'onboarding.status': 1 });

export const Institution = model<InstitutionFields>('Institution', institutionSchema);

/** The person-set part of one step, with every field present. */
export function stepFields(doc: InstitutionDoc, key: string): ChecklistStepFields {
  const raw: Partial<ChecklistStepFields> = (doc.onboarding?.steps ?? {})[key] ?? {};
  return {
    ownerId: raw.ownerId ?? null,
    ownerName: raw.ownerName ?? null,
    dueDate: raw.dueDate ?? null,
    blockedReason: raw.blockedReason ?? null,
    completedBy: raw.completedBy ?? null,
    completedByName: raw.completedByName ?? null,
    completedAt: raw.completedAt ?? null,
    stuckNotifiedAt: raw.stuckNotifiedAt ?? null,
  };
}

export function toInstitutionDto(doc: InstitutionDoc): InstitutionDto {
  const onboarding = doc.onboarding ?? { status: 'onboarding', liveAt: null };
  return {
    id: doc._id.toString(),
    name: doc.name,
    catalogYear: doc.catalogYear,
    termSystem: doc.termSystem,
    state: doc.state ?? null,
    contacts: (doc.contacts ?? []).map((c) => ({
      name: c.name,
      email: c.email,
      title: c.title ?? null,
    })),
    onboarding: {
      status: onboarding.status ?? 'onboarding',
      liveAt: onboarding.liveAt ? onboarding.liveAt.toISOString() : null,
      liveBy:
        doc.onboarding?.liveBy && doc.onboarding.liveByName
          ? { id: doc.onboarding.liveBy.toString(), name: doc.onboarding.liveByName }
          : null,
    },
    demo: doc.demo ?? false,
    createdBy: doc.createdBy ? doc.createdBy.toString() : null,
    createdAt: doc.createdAt.toISOString(),
    updatedAt: doc.updatedAt.toISOString(),
  };
}
