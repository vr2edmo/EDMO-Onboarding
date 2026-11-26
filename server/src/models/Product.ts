import { Schema, model, type HydratedDocument } from 'mongoose';
import { DEPLOYMENT_MODES, type DeploymentMode, type Product as ProductDto } from '@tce/shared';

export interface SubFeatureFields {
  key: string;
  name: string;
  description: string;
}

/**
 * The product catalog. Data-driven: a sixth product is a document here, not code. The
 * `webhookSecret` signs entitlement webhooks and is never returned by the API.
 */
export interface ProductFields {
  key: string;
  name: string;
  shortDescription: string;
  billableUnit: string;
  deploymentModes: DeploymentMode[];
  subFeatures: SubFeatureFields[];
  webhookUrl: string | null;
  webhookSecret: string | null;
  provisioningUrl: string | null;
  intakeUrl: string | null;
  active: boolean;
  sortOrder: number;
  createdAt: Date;
  updatedAt: Date;
}

export type ProductDoc = HydratedDocument<ProductFields>;

const subFeatureSchema = new Schema<SubFeatureFields>(
  {
    key: { type: String, required: true },
    name: { type: String, required: true },
    description: { type: String, default: '' },
  },
  { _id: false },
);

const productSchema = new Schema<ProductFields>(
  {
    key: { type: String, required: true, unique: true, trim: true },
    name: { type: String, required: true, trim: true },
    shortDescription: { type: String, default: '' },
    billableUnit: { type: String, required: true, default: 'transcript' },
    deploymentModes: { type: [{ type: String, enum: DEPLOYMENT_MODES }], default: [] },
    subFeatures: { type: [subFeatureSchema], default: [] },
    webhookUrl: { type: String, default: null },
    webhookSecret: { type: String, default: null },
    provisioningUrl: { type: String, default: null },
    intakeUrl: { type: String, default: null },
    active: { type: Boolean, default: true },
    sortOrder: { type: Number, default: 100 },
  },
  { timestamps: true, collection: 'products' },
);

export const Product = model<ProductFields>('Product', productSchema);

export function toProductDto(doc: ProductDoc): ProductDto {
  return {
    id: doc._id.toString(),
    key: doc.key,
    name: doc.name,
    shortDescription: doc.shortDescription,
    billableUnit: doc.billableUnit,
    deploymentModes: [...doc.deploymentModes],
    subFeatures: doc.subFeatures.map((f) => ({
      key: f.key,
      name: f.name,
      description: f.description,
    })),
    webhookUrl: doc.webhookUrl ?? null,
    provisioningUrl: doc.provisioningUrl ?? null,
    intakeUrl: doc.intakeUrl ?? null,
    active: doc.active,
    sortOrder: doc.sortOrder,
    createdAt: doc.createdAt.toISOString(),
    updatedAt: doc.updatedAt.toISOString(),
  };
}
