import { Schema, model, type HydratedDocument, type Types } from 'mongoose';
import type { Contract as ContractDto, ContractLine as ContractLineDto } from '@tce/shared';

export interface ContractLineFields {
  _id: Types.ObjectId;
  productId: Types.ObjectId;
  /** Copied from the product at the time of the contract, so history reads well. */
  productKey: string;
  productName: string;
  billableUnit: string;
  contractedVolume: number;
  ratePerUnit: number;
  overageRate: number;
  startDate: Date;
  endDate: Date;
  subFeatures: string[];
  notes: string | null;
}

/**
 * One version of a contract (SOW). Amending creates the next version with the same
 * `sowReference`; the previous one becomes `superseded`. Nothing is deleted.
 */
export interface ContractFields {
  institutionId: Types.ObjectId;
  sowReference: string;
  version: number;
  status: 'current' | 'superseded';
  startDate: Date;
  endDate: Date;
  notes: string | null;
  amendmentNote: string | null;
  sowFile: { filename: string; sizeBytes: number; storageKey: string; uploadedAt: Date } | null;
  lines: ContractLineFields[];
  supersedes: Types.ObjectId | null;
  createdBy: Types.ObjectId | null;
  createdByName: string | null;
  createdAt: Date;
  updatedAt: Date;
}

export type ContractDoc = HydratedDocument<ContractFields>;

const lineSchema = new Schema<ContractLineFields>({
  productId: { type: Schema.Types.ObjectId, ref: 'Product', required: true },
  productKey: { type: String, required: true },
  productName: { type: String, required: true },
  billableUnit: { type: String, required: true },
  contractedVolume: { type: Number, required: true, min: 0 },
  ratePerUnit: { type: Number, required: true, min: 0 },
  overageRate: { type: Number, required: true, min: 0 },
  startDate: { type: Date, required: true },
  endDate: { type: Date, required: true },
  subFeatures: { type: [String], default: [] },
  notes: { type: String, default: null },
});

const contractSchema = new Schema<ContractFields>(
  {
    institutionId: { type: Schema.Types.ObjectId, ref: 'Institution', required: true },
    sowReference: { type: String, required: true, trim: true },
    version: { type: Number, required: true, min: 1 },
    status: { type: String, enum: ['current', 'superseded'], required: true },
    startDate: { type: Date, required: true },
    endDate: { type: Date, required: true },
    notes: { type: String, default: null },
    amendmentNote: { type: String, default: null },
    sowFile: {
      type: new Schema(
        {
          filename: { type: String, required: true },
          sizeBytes: { type: Number, required: true },
          storageKey: { type: String, required: true },
          uploadedAt: { type: Date, required: true },
        },
        { _id: false },
      ),
      default: null,
    },
    lines: { type: [lineSchema], default: [] },
    supersedes: { type: Schema.Types.ObjectId, ref: 'Contract', default: null },
    createdBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
    createdByName: { type: String, default: null },
  },
  { timestamps: true, collection: 'contracts' },
);

contractSchema.index({ institutionId: 1, status: 1, createdAt: -1 });
contractSchema.index({ institutionId: 1, sowReference: 1, version: 1 }, { unique: true });

export const Contract = model<ContractFields>('Contract', contractSchema);

const day = (d: Date) => d.toISOString().slice(0, 10);

export function toContractLineDto(l: ContractLineFields): ContractLineDto {
  return {
    id: l._id.toString(),
    productId: l.productId.toString(),
    productKey: l.productKey,
    productName: l.productName,
    billableUnit: l.billableUnit,
    contractedVolume: l.contractedVolume,
    ratePerUnit: l.ratePerUnit,
    overageRate: l.overageRate,
    startDate: day(l.startDate),
    endDate: day(l.endDate),
    subFeatures: [...l.subFeatures],
    notes: l.notes ?? null,
  };
}

export function toContractDto(doc: ContractDoc): ContractDto {
  return {
    id: doc._id.toString(),
    institutionId: doc.institutionId.toString(),
    sowReference: doc.sowReference,
    version: doc.version,
    status: doc.status,
    startDate: day(doc.startDate),
    endDate: day(doc.endDate),
    notes: doc.notes ?? null,
    amendmentNote: doc.amendmentNote ?? null,
    sowFile: doc.sowFile
      ? {
          filename: doc.sowFile.filename,
          sizeBytes: doc.sowFile.sizeBytes,
          uploadedAt: doc.sowFile.uploadedAt.toISOString(),
        }
      : null,
    lines: doc.lines.map(toContractLineDto),
    supersedes: doc.supersedes ? doc.supersedes.toString() : null,
    createdBy:
      doc.createdBy && doc.createdByName
        ? { id: doc.createdBy.toString(), name: doc.createdByName }
        : null,
    createdAt: doc.createdAt.toISOString(),
    updatedAt: doc.updatedAt.toISOString(),
  };
}
