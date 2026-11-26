/**
 * User roles. Each is a bundle of permissions (see permissions.ts); routes check permissions,
 * not roles. `super_admin` and `admin` are EDMO staff; `client_admin` and `delegate` belong to
 * one institution. The catalog tool's `institution_admin` became `client_admin` (see
 * LEGACY_ROLE_MAP and `npm run migrate`).
 */
export const ROLES = ['super_admin', 'admin', 'client_admin', 'delegate'] as const;
export type Role = (typeof ROLES)[number];

export const ROLE_LABELS: Record<Role, string> = {
  super_admin: 'Super Admin',
  admin: 'EDMO Admin',
  client_admin: 'Client Admin',
  delegate: 'Delegate',
};

export const ROLE_DESCRIPTIONS: Record<Role, string> = {
  super_admin: 'EDMO leadership and ops: every institution, staff accounts and global settings.',
  admin: 'EDMO staff (CSM, implementation): the institutions assigned to them.',
  client_admin: "The institution's business stakeholder: products, team, usage and billing.",
  delegate:
    'Someone a Client Admin invited for specific tasks, e.g. one connector or catalog review.',
};

/** Roles that existed before the console and what they became. */
export const LEGACY_ROLE_MAP: Record<string, Role> = {
  institution_admin: 'client_admin',
};

/** An account that is `disabled` cannot sign in; a disabled delegate is a revoked one. */
export const USER_STATUSES = ['active', 'disabled'] as const;
export type UserStatus = (typeof USER_STATUSES)[number];

/** How the institution divides its academic year. */
export const TERM_SYSTEMS = ['semester', 'quarter', 'other'] as const;
export type TermSystem = (typeof TERM_SYSTEMS)[number];

export const TERM_SYSTEM_LABELS: Record<TermSystem, string> = {
  semester: 'Semester',
  quarter: 'Quarter',
  other: 'Other',
};

/** The five extraction buckets. Every extracted record belongs to exactly one. */
export const BUCKETS = [
  'course',
  'program',
  'transfer_policy',
  'credit_by_exam',
  'equivalency',
] as const;
export type Bucket = (typeof BUCKETS)[number];

export const BUCKET_LABELS: Record<Bucket, string> = {
  course: 'Courses',
  program: 'Programs',
  transfer_policy: 'Transfer policies',
  credit_by_exam: 'Credit by exam',
  equivalency: 'Equivalencies',
};

/** Session cookie name. Set by the server, read by nothing else (httpOnly). */
export const SESSION_COOKIE = 'tce_session';

/** US states and territories, for the institution profile. */
export const US_STATES = [
  'AL',
  'AK',
  'AZ',
  'AR',
  'CA',
  'CO',
  'CT',
  'DE',
  'DC',
  'FL',
  'GA',
  'HI',
  'ID',
  'IL',
  'IN',
  'IA',
  'KS',
  'KY',
  'LA',
  'ME',
  'MD',
  'MA',
  'MI',
  'MN',
  'MS',
  'MO',
  'MT',
  'NE',
  'NV',
  'NH',
  'NJ',
  'NM',
  'NY',
  'NC',
  'ND',
  'OH',
  'OK',
  'OR',
  'PA',
  'PR',
  'RI',
  'SC',
  'SD',
  'TN',
  'TX',
  'UT',
  'VT',
  'VA',
  'WA',
  'WV',
  'WI',
  'WY',
] as const;

/** Where a source came from. `connector` sources stand for a campus system in a rule-sync conflict. */
export const SOURCE_TYPES = ['pdf', 'url', 'connector'] as const;
export type SourceType = (typeof SOURCE_TYPES)[number];

/** Lifecycle of a source. Ingest runs automatically after upload; extraction is a separate job. */
export const SOURCE_STATUSES = ['queued', 'ingesting', 'ready', 'failed', 'cancelled'] as const;
export type SourceStatus = (typeof SOURCE_STATUSES)[number];

export const SOURCE_STATUS_LABELS: Record<SourceStatus, string> = {
  queued: 'Queued',
  ingesting: 'Reading pages',
  ready: 'Ready',
  failed: 'Failed',
  cancelled: 'Cancelled',
};

/** Kinds of background job. `ingest` reads pages; `extract` runs classify → merge (Phase 2). */
export const JOB_KINDS = ['ingest', 'extract'] as const;
export type JobKind = (typeof JOB_KINDS)[number];

export const JOB_STATUSES = ['queued', 'running', 'succeeded', 'failed', 'cancelled'] as const;
export type JobStatus = (typeof JOB_STATUSES)[number];

export const JOB_STAGES = ['ingest', 'classify', 'extract', 'verify', 'merge'] as const;
export type JobStage = (typeof JOB_STAGES)[number];

export const JOB_STAGE_LABELS: Record<JobStage, string> = {
  ingest: 'Reading pages',
  classify: 'Classifying pages',
  extract: 'Extracting',
  verify: 'Verifying quotes',
  merge: 'Merging',
};

/** Labels the classifier assigns to a page (Phase 2). A page may carry several. */
export const PAGE_LABELS = [
  'course_descriptions',
  'program_requirements',
  'transfer_policy',
  'credit_by_exam',
  'equivalency_table',
  'irrelevant',
] as const;
export type PageLabel = (typeof PAGE_LABELS)[number];

export const PAGE_LABEL_LABELS: Record<PageLabel, string> = {
  course_descriptions: 'Course descriptions',
  program_requirements: 'Program requirements',
  transfer_policy: 'Transfer policy',
  credit_by_exam: 'Credit by exam',
  equivalency_table: 'Equivalency table',
  irrelevant: 'Irrelevant',
};

/** Upload limits, enforced on the server and shown in the client. */
export const UPLOAD_LIMITS = {
  maxFileBytes: 200 * 1024 * 1024,
  maxPages: 2000,
  maxFilesPerUpload: 10,
} as const;

/** Self-assessed by the model, then capped by deterministic checks. */
export const CONFIDENCES = ['high', 'medium', 'low'] as const;
export type Confidence = (typeof CONFIDENCES)[number];

export const CONFIDENCE_RANK: Record<Confidence, number> = { high: 2, medium: 1, low: 0 };

export const FIELD_STATUSES = ['extracted', 'edited', 'verified'] as const;
export type FieldStatus = (typeof FIELD_STATUSES)[number];

export const REVIEW_STATUSES = ['unreviewed', 'in_review', 'verified'] as const;
export type ReviewStatus = (typeof REVIEW_STATUSES)[number];

export const REVIEW_STATUS_LABELS: Record<ReviewStatus, string> = {
  unreviewed: 'Unreviewed',
  in_review: 'In review',
  verified: 'Verified',
};

/** `imported` records came from a connector (a rules file); they carry no page provenance. */
export const RECORD_ORIGINS = ['extracted', 'manual', 'imported'] as const;
export type RecordOrigin = (typeof RECORD_ORIGINS)[number];

export const CHUNK_STATUSES = ['pending', 'running', 'done', 'failed', 'skipped'] as const;
export type ChunkStatus = (typeof CHUNK_STATUSES)[number];

export const CREDIT_UNITS = ['semester', 'quarter', 'clock'] as const;
export type CreditUnit = (typeof CREDIT_UNITS)[number];

export const COURSE_LEVELS = [
  'developmental',
  'lower_division',
  'upper_division',
  'graduate',
] as const;
export type CourseLevel = (typeof COURSE_LEVELS)[number];

/** Which bucket a page label feeds. `irrelevant` feeds none. */
export const BUCKET_FOR_LABEL: Partial<Record<PageLabel, Bucket>> = {
  course_descriptions: 'course',
  program_requirements: 'program',
  transfer_policy: 'transfer_policy',
  credit_by_exam: 'credit_by_exam',
  equivalency_table: 'equivalency',
};

/** Fields the review table shows per bucket; the detail pane shows everything. */
export const BUCKET_SUMMARY_FIELDS: Record<Bucket, string[]> = {
  course: ['courseCode', 'title', 'creditsMin', 'creditsMax', 'courseLevel', 'prerequisites'],
  program: ['name', 'degreeType', 'awardLevel', 'concentration', 'totalCredits'],
  transfer_policy: ['policyType', 'summary', 'numericValue', 'unit'],
  credit_by_exam: ['examProgram', 'examName', 'minScore', 'equivalentCourses'],
  equivalency: ['sendingInstitution', 'sendingCourseCode', 'receivingCourseCodes', 'minGrade'],
};

/** Deterministic-check outcomes attached to a field by the verify stage. */
export const FIELD_FLAGS = [
  'source_not_found',
  'code_pattern',
  'credits_implausible',
  'credits_mismatch',
  'credits_derived',
  'missing_identity',
  'value_implausible',
] as const;
export type FieldFlag = (typeof FIELD_FLAGS)[number];

export const FIELD_FLAG_LABELS: Record<FieldFlag, string> = {
  source_not_found: 'Source not found',
  code_pattern: 'Unusual course code',
  credits_implausible: 'Credits look wrong',
  credits_mismatch: 'Credits differ from quote',
  credits_derived: 'Credits read from quote',
  missing_identity: 'Missing identity field',
  value_implausible: 'Value out of range',
};

/** Record field names per bucket, in display order. Other buckets are filled in Phase 3. */
export const BUCKET_FIELDS: Record<Bucket, string[]> = {
  course: [
    'courseCode',
    'subjectCode',
    'courseNumber',
    'title',
    'creditsMin',
    'creditsMax',
    'creditUnit',
    'description',
    'prerequisites',
    'corequisites',
    'courseLevel',
    'genEdAttributes',
    'crossListedWith',
    'formerCodes',
    'hasLab',
    'repeatable',
    'gradingBasis',
    'stateCommonNumber',
    'learningOutcomes',
    'active',
  ],
  program: [
    'name',
    'degreeType',
    'awardLevel',
    'concentration',
    'college',
    'department',
    'concentrations',
    'totalCredits',
    'minGPA',
    'programResidencyCredits',
    'upperDivisionCreditsMin',
    'genEdFramework',
    'electiveCredits',
    'requirementGroups',
    'notes',
    'programUrl',
  ],
  transfer_policy: [
    'policyType',
    'summary',
    'numericValue',
    'unit',
    'gradeValue',
    'appliesTo',
    'conditions',
    'exceptions',
  ],
  credit_by_exam: [
    'examProgram',
    'examName',
    'minScore',
    'equivalentCourses',
    'creditsAwarded',
    'genEdSatisfied',
    'expiration',
    'notes',
  ],
  equivalency: [
    'sendingInstitution',
    'sendingCourseCode',
    'sendingCourseTitle',
    'sendingCredits',
    'receivingCourseCodes',
    'receivingCredits',
    'minGrade',
    'effectiveTerm',
    'endTerm',
    'agreementType',
    'notes',
  ],
};

/** Human labels for record fields. Falls back to the field name when missing. */
export const FIELD_LABELS: Record<string, string> = {
  courseCode: 'Course code',
  subjectCode: 'Subject',
  courseNumber: 'Number',
  title: 'Title',
  creditsMin: 'Credits (min)',
  creditsMax: 'Credits (max)',
  creditUnit: 'Credit unit',
  description: 'Description',
  prerequisites: 'Prerequisites',
  corequisites: 'Corequisites',
  courseLevel: 'Level',
  genEdAttributes: 'Gen ed attributes',
  crossListedWith: 'Cross-listed with',
  formerCodes: 'Former codes',
  hasLab: 'Has lab',
  repeatable: 'Repeatable',
  gradingBasis: 'Grading basis',
  stateCommonNumber: 'State common number',
  learningOutcomes: 'Learning outcomes',
  active: 'Active',
  name: 'Name',
  degreeType: 'Degree type',
  awardLevel: 'Award level',
  concentration: 'Concentration',
  college: 'College',
  department: 'Department',
  concentrations: 'Concentrations offered',
  totalCredits: 'Total credits',
  minGPA: 'Minimum GPA',
  programResidencyCredits: 'Residency credits',
  upperDivisionCreditsMin: 'Upper-division credits (min)',
  genEdFramework: 'Gen ed framework',
  electiveCredits: 'Elective credits',
  requirementGroups: 'Requirement groups',
  notes: 'Notes',
  programUrl: 'Program URL',
  policyType: 'Policy type',
  summary: 'Summary',
  numericValue: 'Value',
  unit: 'Unit',
  gradeValue: 'Grade',
  appliesTo: 'Applies to',
  conditions: 'Conditions',
  exceptions: 'Exceptions',
  examProgram: 'Program',
  examName: 'Exam',
  minScore: 'Minimum score',
  equivalentCourses: 'Equivalent courses',
  creditsAwarded: 'Credits awarded',
  genEdSatisfied: 'Gen ed satisfied',
  expiration: 'Expiration',
  sendingInstitution: 'Sending institution',
  sendingCourseCode: 'Sending course',
  sendingCourseTitle: 'Sending course title',
  sendingCredits: 'Sending credits',
  receivingCourseCodes: 'Receiving courses',
  receivingCredits: 'Receiving credits',
  minGrade: 'Minimum grade',
  effectiveTerm: 'Effective term',
  endTerm: 'End term',
  agreementType: 'Agreement type',
};

export const CONFIDENCE_LABELS: Record<Confidence, string> = {
  high: 'High',
  medium: 'Medium',
  low: 'Low',
};

/** Program bucket enums. */
export const AWARD_LEVELS = [
  'certificate',
  'associate',
  'bachelor',
  'master',
  'doctorate',
  'minor',
] as const;
export type AwardLevel = (typeof AWARD_LEVELS)[number];

export const REQUIREMENT_GROUP_TYPES = [
  'all_of',
  'choose_n_courses',
  'choose_n_credits',
  'credit_bucket',
] as const;
export type RequirementGroupType = (typeof REQUIREMENT_GROUP_TYPES)[number];

export const REQUIREMENT_GROUP_TYPE_LABELS: Record<RequirementGroupType, string> = {
  all_of: 'All of',
  choose_n_courses: 'Choose N courses',
  choose_n_credits: 'Choose N credits',
  credit_bucket: 'Credit bucket',
};

/** Transfer policy statement types. */
export const POLICY_TYPES = [
  'max_transfer_credits',
  'max_two_year_credits',
  'residency_requirement',
  'min_transfer_grade',
  'pass_fail_acceptance',
  'credit_age_limit',
  'accreditation_requirement',
  'quarter_semester_conversion',
  'remedial_exclusion',
  'gpa_treatment',
  'placeholder_elective_credit',
  'associate_block_transfer',
  'state_articulation_agreement',
  'international_credit',
  'other',
] as const;
export type PolicyType = (typeof POLICY_TYPES)[number];

export const POLICY_TYPE_LABELS: Record<PolicyType, string> = {
  max_transfer_credits: 'Maximum transfer credits',
  max_two_year_credits: 'Maximum two-year credits',
  residency_requirement: 'Residency requirement',
  min_transfer_grade: 'Minimum transfer grade',
  pass_fail_acceptance: 'Pass/fail acceptance',
  credit_age_limit: 'Credit age limit',
  accreditation_requirement: 'Accreditation requirement',
  quarter_semester_conversion: 'Quarter/semester conversion',
  remedial_exclusion: 'Remedial exclusion',
  gpa_treatment: 'GPA treatment',
  placeholder_elective_credit: 'Placeholder elective credit',
  associate_block_transfer: 'Associate block transfer',
  state_articulation_agreement: 'State articulation agreement',
  international_credit: 'International credit',
  other: 'Other',
};

/** Credit by exam and non-traditional credit programs. */
export const EXAM_PROGRAMS = [
  'AP',
  'IB',
  'CLEP',
  'DSST',
  'AICE',
  'military_ACE',
  'PLA',
  'CPL',
  'other',
] as const;
export type ExamProgram = (typeof EXAM_PROGRAMS)[number];

export const EXAM_PROGRAM_LABELS: Record<ExamProgram, string> = {
  AP: 'AP',
  IB: 'IB',
  CLEP: 'CLEP',
  DSST: 'DSST',
  AICE: 'AICE',
  military_ACE: 'Military (ACE)',
  PLA: 'Prior learning',
  CPL: 'Credit for prior learning',
  other: 'Other',
};

export const AGREEMENT_TYPES = [
  'equivalency_table',
  'articulation_agreement',
  'program_pathway',
] as const;
export type AgreementType = (typeof AGREEMENT_TYPES)[number];

/** Labels for enum values shown in tables and the detail pane. */
export const ENUM_LABELS: Record<string, Record<string, string>> = {
  policyType: POLICY_TYPE_LABELS,
  examProgram: EXAM_PROGRAM_LABELS,
  type: REQUIREMENT_GROUP_TYPE_LABELS,
  awardLevel: {
    certificate: 'Certificate',
    associate: 'Associate',
    bachelor: 'Bachelor',
    master: 'Master',
    doctorate: 'Doctorate',
    minor: 'Minor',
  },
  agreementType: {
    equivalency_table: 'Equivalency table',
    articulation_agreement: 'Articulation agreement',
    program_pathway: 'Program pathway',
  },
  courseLevel: {
    developmental: 'Developmental',
    lower_division: 'Lower division',
    upper_division: 'Upper division',
    graduate: 'Graduate',
  },
  creditUnit: {
    semester: 'Semester',
    quarter: 'Quarter',
    clock: 'Clock hours',
  },
};

/** Fields whose values are course codes (one or a list); the UI links them to course records. */
export const COURSE_CODE_FIELDS = new Set([
  'crossListedWith',
  'formerCodes',
  'equivalentCourses',
  'receivingCourseCodes',
]);

/**
 * What the audit log records. The first six are record review actions from the catalog
 * module; the rest are console actions (Phase 0 of the console adds sessions, users and
 * institutions; later phases add products, requests, contracts, connectors and view-as).
 */
export const AUDIT_ACTIONS = [
  'edit',
  'verify',
  'resolve_conflict',
  'add',
  'delete',
  'restore',
  'login',
  'login_failed',
  'logout',
  'user_create',
  'user_update',
  'institution_create',
  'institution_update',
  'product_enable',
  'product_disable',
  'subscription_update',
  'request_create',
  'request_update',
  'contract_create',
  'contract_amend',
  'product_catalog_update',
  'api_key_create',
  'api_key_revoke',
  'settings_update',
  'invoice_create',
  'invoice_update',
  'usage_alert',
  'invite_create',
  'invite_accept',
  'product_user_create',
  'product_user_update',
  'connector_create',
  'connector_update',
  'connector_delete',
  'connector_run',
  'secret_set',
  'connector_approve',
  'connector_cancel',
  'checklist_update',
  'go_live_check',
  'go_live',
  'view_as_start',
  'view_as_end',
] as const;
export type AuditAction = (typeof AUDIT_ACTIONS)[number];

export const AUDIT_ACTION_LABELS: Record<AuditAction, string> = {
  edit: 'Edited',
  verify: 'Verified',
  resolve_conflict: 'Resolved conflict',
  add: 'Added',
  delete: 'Deleted',
  restore: 'Restored',
  login: 'Signed in',
  login_failed: 'Sign-in failed',
  logout: 'Signed out',
  user_create: 'User created',
  user_update: 'User updated',
  institution_create: 'Institution created',
  institution_update: 'Institution updated',
  product_enable: 'Product turned on',
  product_disable: 'Product turned off',
  subscription_update: 'Subscription updated',
  request_create: 'Request submitted',
  request_update: 'Request updated',
  contract_create: 'Contract entered',
  contract_amend: 'Contract amended',
  product_catalog_update: 'Product catalog changed',
  api_key_create: 'API key created',
  api_key_revoke: 'API key revoked',
  settings_update: 'Settings changed',
  invoice_create: 'Invoice uploaded',
  invoice_update: 'Invoice updated',
  usage_alert: 'Usage alert',
  invite_create: 'Delegate invited',
  invite_accept: 'Invitation accepted',
  product_user_create: 'Product user added',
  product_user_update: 'Product user updated',
  connector_create: 'Connector created',
  connector_update: 'Connector changed',
  connector_delete: 'Connector removed',
  connector_run: 'Connector run',
  secret_set: 'Credential set',
  connector_approve: 'Connector go-live approved',
  connector_cancel: 'Connector run stopped',
  checklist_update: 'Checklist step updated',
  go_live_check: 'Go-live check run',
  go_live: 'Institution went live',
  view_as_start: 'View-as session started',
  view_as_end: 'View-as session ended',
};

/** The onboarding checklist, in display order. Steps that do not apply are hidden. */
export const ONBOARDING_STEPS = [
  'profile',
  'contract',
  'catalog',
  'connectors',
  'productUsers',
  'goLive',
] as const;
export type OnboardingStepKey = (typeof ONBOARDING_STEPS)[number];

export const ONBOARDING_STEP_LABELS: Record<OnboardingStepKey, string> = {
  profile: 'Institution profile',
  contract: 'Contract review',
  catalog: 'Catalog and policies',
  connectors: 'Connectors',
  productUsers: 'Product users',
  goLive: 'Test and go-live',
};

export const CHECKLIST_STATUSES = ['not_started', 'in_progress', 'blocked', 'done'] as const;
export type ChecklistStatus = (typeof CHECKLIST_STATUSES)[number];

export const CHECKLIST_STATUS_LABELS: Record<ChecklistStatus, string> = {
  not_started: 'Not started',
  in_progress: 'In progress',
  blocked: 'Blocked',
  done: 'Done',
};

export const ONBOARDING_STATUSES = ['onboarding', 'live'] as const;
export type OnboardingStatus = (typeof ONBOARDING_STATUSES)[number];

/** A checklist step with no activity for this long is flagged "stuck" on the portfolio. */
export const STUCK_AFTER_DAYS = 14;

/** What an audit entry is about. */
export const AUDIT_TARGET_TYPES = [
  'record',
  'user',
  'institution',
  'session',
  'product',
  'subscription',
  'request',
  'contract',
  'api_key',
  'settings',
  'invoice',
  'usage',
  'product_user',
  'connector',
] as const;
export type AuditTargetType = (typeof AUDIT_TARGET_TYPES)[number];

/**
 * How the review UI edits each record field. The server validates values against the bucket
 * schemas; this map only chooses the editor and the display.
 */
export type FieldKind =
  'text' | 'longtext' | 'number' | 'boolean' | 'enum' | 'list' | 'codes' | 'groups' | 'url';

export const FIELD_KINDS: Record<string, FieldKind> = {
  courseCode: 'text',
  subjectCode: 'text',
  courseNumber: 'text',
  title: 'text',
  creditsMin: 'number',
  creditsMax: 'number',
  creditUnit: 'enum',
  description: 'longtext',
  prerequisites: 'longtext',
  corequisites: 'longtext',
  courseLevel: 'enum',
  genEdAttributes: 'list',
  crossListedWith: 'codes',
  formerCodes: 'codes',
  hasLab: 'boolean',
  repeatable: 'boolean',
  gradingBasis: 'text',
  stateCommonNumber: 'text',
  learningOutcomes: 'list',
  active: 'boolean',
  name: 'text',
  degreeType: 'text',
  awardLevel: 'enum',
  concentration: 'text',
  college: 'text',
  department: 'text',
  concentrations: 'list',
  totalCredits: 'number',
  minGPA: 'number',
  programResidencyCredits: 'number',
  upperDivisionCreditsMin: 'number',
  genEdFramework: 'text',
  electiveCredits: 'number',
  requirementGroups: 'groups',
  notes: 'longtext',
  programUrl: 'url',
  policyType: 'enum',
  summary: 'longtext',
  numericValue: 'number',
  unit: 'text',
  gradeValue: 'text',
  appliesTo: 'text',
  conditions: 'longtext',
  exceptions: 'longtext',
  examProgram: 'enum',
  examName: 'text',
  minScore: 'number',
  equivalentCourses: 'codes',
  creditsAwarded: 'number',
  genEdSatisfied: 'text',
  expiration: 'text',
  sendingInstitution: 'text',
  sendingCourseCode: 'text',
  sendingCourseTitle: 'text',
  sendingCredits: 'number',
  receivingCourseCodes: 'codes',
  receivingCredits: 'number',
  minGrade: 'text',
  effectiveTerm: 'text',
  endTerm: 'text',
  agreementType: 'enum',
};

/** Fields that make up a bucket's dedupe key; editing one re-keys the record. */
export const IDENTITY_FIELDS: Record<Bucket, string[]> = {
  course: ['courseCode'],
  program: ['name', 'degreeType', 'concentration'],
  transfer_policy: ['policyType', 'appliesTo'],
  credit_by_exam: ['examProgram', 'examName', 'minScore'],
  equivalency: ['sendingInstitution', 'sendingCourseCode'],
};

/** Keyboard shortcuts on the Review screen, for the help popover. */
export const REVIEW_SHORTCUTS: { keys: string; action: string }[] = [
  { keys: 'J / K', action: 'Next / previous record' },
  { keys: '↓ / ↑', action: 'Next / previous field' },
  { keys: 'E', action: 'Edit the focused field' },
  { keys: 'F', action: 'Verify the focused field' },
  { keys: 'V', action: 'Verify the record' },
  { keys: 'Enter', action: 'Save the edit' },
  { keys: 'Esc', action: 'Cancel the edit, then close the record' },
  { keys: '?', action: 'Show this help' },
];

/** The most records one bulk verify call may touch. */
export const BULK_VERIFY_MAX = 5000;

/** How an institution runs a product: inside their CRM or EDMO's standalone version. */
export const DEPLOYMENT_MODES = ['crm_embedded', 'standalone'] as const;
export type DeploymentMode = (typeof DEPLOYMENT_MODES)[number];

export const DEPLOYMENT_MODE_LABELS: Record<DeploymentMode, string> = {
  crm_embedded: 'Embedded in CRM',
  standalone: 'Standalone',
};

/** CRMs EDMO's products embed in; the subscription stores any name, these are suggestions. */
export const CRM_NAMES = ['Slate', 'Salesforce', 'Dynamics'] as const;

/**
 * One subscription per institution per product. `not_contracted` has no contract line;
 * `active` and `paused` are the client's on/off within the contract; `ended` means the
 * contract line ended or was removed by an amendment.
 */
export const SUBSCRIPTION_STATUSES = ['not_contracted', 'active', 'paused', 'ended'] as const;
export type SubscriptionStatus = (typeof SUBSCRIPTION_STATUSES)[number];

export const SUBSCRIPTION_STATUS_LABELS: Record<SubscriptionStatus, string> = {
  not_contracted: 'Not in contract',
  active: 'On',
  paused: 'Off',
  ended: 'Ended',
};

export const REQUEST_TYPES = ['new_product', 'more_volume', 'sub_feature', 'other'] as const;
export type RequestType = (typeof REQUEST_TYPES)[number];

export const REQUEST_TYPE_LABELS: Record<RequestType, string> = {
  new_product: 'New product',
  more_volume: 'More volume',
  sub_feature: 'Sub-feature',
  other: 'Other',
};

export const REQUEST_STATUSES = [
  'submitted',
  'in_discussion',
  'quoted',
  'approved',
  'declined',
] as const;
export type RequestStatus = (typeof REQUEST_STATUSES)[number];

export const REQUEST_STATUS_LABELS: Record<RequestStatus, string> = {
  submitted: 'Submitted',
  in_discussion: 'In discussion',
  quoted: 'Quoted',
  approved: 'Approved',
  declined: 'Declined',
};

/** Statuses EDMO still has to act on. */
export const REQUEST_OPEN_STATUSES: readonly RequestStatus[] = [
  'submitted',
  'in_discussion',
  'quoted',
];

/** The default billable unit for transcript-based processing. */
export const DEFAULT_BILLABLE_UNIT = 'transcript';

/** Prefix of every product API key, so a leaked key is recognisable in logs and scanners. */
export const API_KEY_PREFIX = 'edmo_';

export const INVOICE_STATUSES = ['issued', 'paid', 'overdue'] as const;
export type InvoiceStatus = (typeof INVOICE_STATUSES)[number];

export const INVOICE_STATUS_LABELS: Record<InvoiceStatus, string> = {
  issued: 'Issued',
  paid: 'Paid',
  overdue: 'Overdue',
};

/** Percent of contracted volume at which usage alerts fire, once per threshold per term. */
export const USAGE_ALERT_THRESHOLDS = [80, 100] as const;
export type UsageAlertThreshold = (typeof USAGE_ALERT_THRESHOLDS)[number];

/** The most usage events one POST may carry. */
export const USAGE_BATCH_MAX = 1000;

/** Roles a standalone product's own accounts can hold. They never sign in to the console. */
export const PRODUCT_USER_ROLES = ['registrar', 'processor'] as const;
export type ProductUserRole = (typeof PRODUCT_USER_ROLES)[number];

export const PRODUCT_USER_ROLE_LABELS: Record<ProductUserRole, string> = {
  registrar: 'Registrar',
  processor: 'Processor',
};

export const PRODUCT_USER_STATUSES = ['active', 'deactivated'] as const;
export type ProductUserStatus = (typeof PRODUCT_USER_STATUSES)[number];

/** Whether the product has acknowledged the latest change to a product user. */
export const SYNC_STATUSES = ['pending', 'synced', 'failed'] as const;
export type SyncStatus = (typeof SYNC_STATUSES)[number];

export const INVITE_STATUSES = ['pending', 'accepted', 'expired', 'revoked'] as const;
export type InviteStatus = (typeof INVITE_STATUSES)[number];

/** What a connector can do. */
export const CONNECTOR_CAPABILITIES = ['fetch_transcripts', 'write_results', 'sync_rules'] as const;
export type ConnectorCapability = (typeof CONNECTOR_CAPABILITIES)[number];

export const CONNECTOR_CAPABILITY_LABELS: Record<ConnectorCapability, string> = {
  fetch_transcripts: 'Fetch transcripts',
  write_results: 'Write evaluation results',
  sync_rules: 'Sync articulation rules',
};

/** How the console talks to the campus system. */
export const INTEGRATION_PATTERNS = ['api', 'sftp_file', 'onprem_agent'] as const;
export type IntegrationPattern = (typeof INTEGRATION_PATTERNS)[number];

export const INTEGRATION_PATTERN_LABELS: Record<IntegrationPattern, string> = {
  api: 'API',
  sftp_file: 'SFTP file exchange',
  onprem_agent: 'On-campus agent',
};

export const CONNECTOR_ENVIRONMENTS = ['sandbox', 'production'] as const;
export type ConnectorEnvironment = (typeof CONNECTOR_ENVIRONMENTS)[number];

export const CONNECTOR_SCHEDULES = ['manual', 'hourly', 'daily', 'on_event'] as const;
export type ConnectorSchedule = (typeof CONNECTOR_SCHEDULES)[number];

export const CONNECTOR_SCHEDULE_LABELS: Record<ConnectorSchedule, string> = {
  manual: 'Manual',
  hourly: 'Every hour',
  daily: 'Every day',
  on_event: 'When the campus system notifies EDMO',
};

/** Health, derived from the setup state and recent runs. */
export const CONNECTOR_STATUSES = [
  'not_configured',
  'healthy',
  'degraded',
  'failing',
  'paused',
] as const;
export type ConnectorStatus = (typeof CONNECTOR_STATUSES)[number];

export const CONNECTOR_STATUS_LABELS: Record<ConnectorStatus, string> = {
  not_configured: 'Not configured',
  healthy: 'Healthy',
  degraded: 'Degraded',
  failing: 'Failing',
  paused: 'Paused',
};

/** The setup wizard's steps, in order. `setupStep` is the first one not yet done. */
export const CONNECTOR_SETUP_STEPS = [
  'connector',
  'environment',
  'pattern',
  'settings',
  'test',
  'mapping',
  'schedule',
  'review',
  'done',
] as const;
export type ConnectorSetupStep = (typeof CONNECTOR_SETUP_STEPS)[number];

export const CONNECTOR_RUN_KINDS = ['test', 'dry_run', 'run'] as const;
export type ConnectorRunKind = (typeof CONNECTOR_RUN_KINDS)[number];

export const CONNECTOR_RUN_STATUSES = [
  'running',
  'succeeded',
  'partial',
  'failed',
  'cancelled',
] as const;
export type ConnectorRunStatus = (typeof CONNECTOR_RUN_STATUSES)[number];

/** Days after which a stored credential gets a rotation reminder. */
export const SECRET_ROTATION_DAYS = 90;

/** For two-way rule sync: which side wins when a rule differs. */
export const SOURCES_OF_TRUTH = ['manual', 'edmo', 'external'] as const;
export type SourceOfTruth = (typeof SOURCES_OF_TRUTH)[number];

export const SOURCE_OF_TRUTH_LABELS: Record<SourceOfTruth, string> = {
  manual: 'Manual review (differences go to the conflict queue)',
  edmo: "EDMO's rules win (pushed to the campus system)",
  external: "The campus system's rules win (EDMO is updated)",
};

/** Outcomes a simulated connector can be made to produce; definitions pick a subset. */
export const SIMULATION_SCENARIOS = {
  success: 'Success',
  bad_credentials: 'Bad credentials',
  timeout: 'Timeout',
  field_mismatch: 'Field mismatch',
  partial_failure: 'Partial failure (some records fail)',
  slow: 'Slow (many records, for the kill switch)',
} as const;
export type SimulationScenario = keyof typeof SIMULATION_SCENARIOS;
