import type { ProductInput } from '@tce/shared';
import { Product, type ProductDoc } from '../models/Product.js';
import { conflict, notFound } from '../lib/httpError.js';

/**
 * The five products EDMO sells today. The seed loads them; a Super Admin can edit them or
 * add a sixth in the catalog screen. Nothing else in the code knows a product by name.
 */
export const DEFAULT_PRODUCTS: ProductInput[] = [
  {
    key: 'tce',
    name: 'Transfer Credit Evaluator',
    shortDescription:
      'Maps a transfer student’s prior courses to your courses and recommends programs.',
    billableUnit: 'transcript',
    deploymentModes: ['crm_embedded', 'standalone'],
    subFeatures: [
      {
        key: 'program_recommendations',
        name: 'Program recommendations',
        description: 'Suggests programs the evaluated credits fit best.',
      },
      {
        key: 'articulation_sync',
        name: 'Articulation rule sync',
        description: 'Keeps equivalency rules in step with Banner or TES.',
      },
    ],
    webhookUrl: null,
    provisioningUrl: null,
    intakeUrl: null,
    active: true,
    sortOrder: 10,
  },
  {
    key: 'gpa',
    name: 'GPA Calculator',
    shortDescription: 'Recalculates GPAs from transcripts under your grading policy.',
    billableUnit: 'transcript',
    deploymentModes: ['crm_embedded', 'standalone'],
    subFeatures: [],
    webhookUrl: null,
    provisioningUrl: null,
    intakeUrl: null,
    active: true,
    sortOrder: 20,
  },
  {
    key: 'id_verification',
    name: 'ID Verification',
    shortDescription: 'Verifies applicant identity documents.',
    billableUnit: 'check',
    deploymentModes: ['crm_embedded', 'standalone'],
    subFeatures: [],
    webhookUrl: null,
    provisioningUrl: null,
    intakeUrl: null,
    active: true,
    sortOrder: 30,
  },
  {
    key: 'interview_analyzer',
    name: 'Interview Analyzer',
    shortDescription: 'Scores recorded admissions interviews against your rubric.',
    billableUnit: 'interview',
    deploymentModes: ['crm_embedded', 'standalone'],
    subFeatures: [],
    webhookUrl: null,
    provisioningUrl: null,
    intakeUrl: null,
    active: true,
    sortOrder: 40,
  },
  {
    key: 'application_evaluator',
    name: 'Application Evaluator',
    shortDescription: 'Reads and scores applications under your review rubric.',
    billableUnit: 'application',
    deploymentModes: ['crm_embedded', 'standalone'],
    subFeatures: [],
    webhookUrl: null,
    provisioningUrl: null,
    intakeUrl: null,
    active: true,
    sortOrder: 50,
  },
];

/** Creates any default product that does not exist yet; existing ones are left as edited. */
export async function ensureDefaultProducts(): Promise<ProductDoc[]> {
  const docs: ProductDoc[] = [];
  for (const p of DEFAULT_PRODUCTS) {
    const existing = await Product.findOne({ key: p.key });
    docs.push(existing ?? (await Product.create(p)));
  }
  return docs;
}

export async function listProducts(options: { activeOnly: boolean }): Promise<ProductDoc[]> {
  return Product.find(options.activeOnly ? { active: true } : {}).sort({ sortOrder: 1, name: 1 });
}

export async function loadProduct(id: string): Promise<ProductDoc> {
  const doc = await Product.findById(id);
  if (!doc) throw notFound('Product not found');
  return doc;
}

export async function createProduct(input: ProductInput): Promise<ProductDoc> {
  if (await Product.exists({ key: input.key })) {
    throw conflict(`A product with the key "${input.key}" already exists`);
  }
  return Product.create(input);
}

export async function updateProduct(
  doc: ProductDoc,
  input: Partial<ProductInput>,
): Promise<ProductDoc> {
  if (input.key && input.key !== doc.key && (await Product.exists({ key: input.key }))) {
    throw conflict(`A product with the key "${input.key}" already exists`);
  }
  doc.set(input);
  await doc.save();
  return doc;
}
