import type {
  ChecklistStatus,
  ConnectorStatus,
  OnboardingStatus,
  OnboardingStepKey,
  TermSystem,
} from '../constants.js';

/** A main contact at the institution (the checklist's profile step asks for at least one). */
export interface InstitutionContact {
  name: string;
  email: string;
  /** Their job title, e.g. "Registrar"; null when not given. */
  title: string | null;
}

/** An institution workspace. */
export interface Institution {
  id: string;
  name: string;
  /** e.g. "2026-2027" */
  catalogYear: string;
  termSystem: TermSystem;
  /** Two-letter state code, or null when unknown. */
  state: string | null;
  contacts: InstitutionContact[];
  /** Onboarding until an EDMO Admin marks it live; then the home screen becomes the overview. */
  onboarding: {
    status: OnboardingStatus;
    liveAt: string | null;
    liveBy: { id: string; name: string } | null;
  };
  /** Demo data from `npm run seed:demo`, clearly separate from real institutions. */
  demo: boolean;
  createdBy: string | null;
  createdAt: string;
  updatedAt: string;
}

/** Institution plus counts the workspaces list shows. */
export interface InstitutionSummary extends Institution {
  adminCount: number;
  /** Records in the workspace (deleted ones excluded) and how many are verified. */
  recordCount: number;
  verifiedCount: number;
}

/** One connector as the checklist's connectors step lists it. */
export interface ChecklistConnector {
  id: string;
  name: string;
  definitionName: string;
  simulated: boolean;
  status: ConnectorStatus;
  /** Set up to the end of the wizard. */
  configured: boolean;
  /** A write connector in production that still needs its dry run and approval. */
  awaitingGoLive: boolean;
}

/** A standalone product and how many active product users it has. */
export interface ChecklistProductUsers {
  productId: string;
  productName: string;
  activeUsers: number;
}

/** One step of the onboarding checklist, computed from the institution's data. */
export interface ChecklistStep {
  key: OnboardingStepKey;
  label: string;
  description: string;
  status: ChecklistStatus;
  /** Who it is assigned to; null when nobody yet. */
  owner: { id: string; name: string } | null;
  /** Who usually does it when nobody is assigned, e.g. "Client Admin" or "EDMO". */
  defaultOwner: string;
  /** YYYY-MM-DD or null. */
  dueDate: string | null;
  blockedReason: string | null;
  /** What is left to do, one line each; empty once done. */
  remaining: string[];
  /** The screen where the work happens, relative to the workspace (e.g. "/products"). */
  href: string | null;
  /** The last change that counts as work on this step; null when nothing happened yet. */
  lastActivityAt: string | null;
  /** Not done and idle for STUCK_AFTER_DAYS. */
  stuck: boolean;
  /** Marked done by a person rather than computed (connectors: "none needed"). */
  completedManually: { by: { id: string; name: string }; at: string } | null;
  /** Whether a person may mark this step done by hand. */
  canCompleteManually: boolean;
  connectors?: ChecklistConnector[];
  productUsers?: ChecklistProductUsers[];
}

/** The simulated end-to-end check an EDMO Admin runs before marking the institution live. */
export interface GoLiveCheck {
  at: string;
  by: { id: string; name: string };
  ok: boolean;
  /** Always true in this prototype: no transcript is sent anywhere. */
  simulated: true;
  results: {
    productKey: string;
    productName: string;
    ok: boolean;
    samples: number;
    processed: number;
    message: string;
  }[];
}

export interface OnboardingState {
  institutionId: string;
  status: OnboardingStatus;
  liveAt: string | null;
  liveBy: { id: string; name: string } | null;
  /** When onboarding started: the institution's creation. */
  startedAt: string;
  steps: ChecklistStep[];
  progress: { done: number; total: number };
  /** Any step stuck. */
  stuck: boolean;
  goLiveCheck: GoLiveCheck | null;
  /** Every other step is done and the check passed: go-live may be marked. */
  canGoLive: boolean;
}

/** One row of the EDMO portfolio. */
export interface PortfolioRow extends InstitutionSummary {
  progress: { done: number; total: number };
  stuckSteps: { key: OnboardingStepKey; label: string; idleDays: number }[];
  /** The product closest to its contracted volume; null without a contract line. */
  usage: { productName: string; percent: number } | null;
  /** Usage alerts fired in the current term. */
  alerts: number;
  openRequests: number;
  connectors: { total: number; healthy: number; failing: number; notConfigured: number };
  lastActivityAt: string | null;
}

/** An EDMO Admin viewing the console as the client's Client Admin, read-only. */
export interface ViewAsSession {
  institutionId: string;
  institutionName: string;
  startedAt: string;
}
