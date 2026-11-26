import type { Confidence, FieldStatus, ReviewStatus } from '@tce/shared';
import type { BadgeTone } from '../ui/Badge.tsx';

export const confidenceTone: Record<Confidence, BadgeTone> = {
  high: 'success',
  medium: 'warning',
  low: 'error',
};

export const fieldStatusTone: Record<FieldStatus, BadgeTone> = {
  extracted: 'neutral',
  edited: 'info',
  verified: 'success',
};

export const reviewStatusTone: Record<ReviewStatus, BadgeTone> = {
  unreviewed: 'neutral',
  in_review: 'info',
  verified: 'success',
};
