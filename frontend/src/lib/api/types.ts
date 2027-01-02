export type Confidence = "LOW" | "MEDIUM" | "HIGH";

export interface PredictedRating {
  quality: number;
  difficulty: number;
  confidence: Confidence;
  basis: "PREDICTED";
  sectionsPredicted: number;
  sections: number;
}

export interface InstructorRating {
  name: string;
  predictedQuality: number | null;
  predictedDifficulty: number | null;
  confidence: Confidence | null;
  ratingCount: number | null;
  courseSpecific: boolean;
}

/** An instructor's stored average rating in one calendar year (1.00 to 5.00; 5 is best quality / hardest). */
export interface YearRating {
  year: number;
  quality: number;
  difficulty: number;
  ratings: number;
  lowSample: boolean;
}

export interface InstructorRatingHistory {
  name: string;
  years: YearRating[];
}

export interface CourseCondition {
  code: string;
  message: string;
  evidenceLevel: string;
  outcome: "UNVERIFIED";
}

export interface CourseSummary {
  courseId: string;
  subject: string;
  number: string;
  title: string;
  credits: number;
  sectionCount: number;
  predictedRating: PredictedRating | null;
}

/** One line of the search suggestions. */
export type CourseSuggestionItem = Pick<CourseSummary, "courseId" | "title" | "credits">;

export interface CourseSearchResponse {
  items: CourseSummary[];
  page: number;
  size: number;
  totalItems: number;
  totalPages: number;
}

export interface CourseDetail extends Omit<CourseSummary, "sectionCount"> {
  description: string | null;
  conditions: CourseCondition[];
  sections: {
    crn: string;
    sectionCode: string;
    componentType: string;
    lectureLink: string | null;
    credits: number;
    status: "OPEN" | "CLOSED" | "UNKNOWN";
    instructors: string[];
    instructorRatings: InstructorRating[];
    meetings: { days: string[]; start: string; end: string; location: string | null }[];
    enrollment?: Enrollment | null;
  }[];
  /** Yearly history of this term's instructors; empty when the backend has no ratings data. */
  ratingHistory: InstructorRatingHistory[];
  /** Rate My Professors profiles of this term's instructors; an instructor without one is absent. */
  observedRatings: ObservedRating[];
  /** Null when the catalog has no structured requirements, which never means there are none. */
  requirements: CourseRequirements | null;
}

/** Real student ratings as last read from Rate My Professors, never a prediction. */
export interface ObservedRating {
  name: string; rating: number | null; difficulty: number | null; wouldTakeAgainPercent: number | null; ratingCount: number;
  lowSample: boolean; profileUrl: string; department: string | null; matchConfirmed: boolean; fetchedAt: string | null;
}
/** A group (`op` and `args`) or one course (`courseId`), with AND and OR as stored. */
export interface PrerequisiteRule { op: "AND" | "OR" | null; args: PrerequisiteRule[]; courseId: string | null; title: string | null; concurrent: boolean }
export interface CourseRequirements {
  prerequisiteStatus: string | null; prerequisiteRule: PrerequisiteRule | null; prerequisiteSourceText: string | null;
  corequisiteStatus: string | null; restrictionStatus: string | null; crossListings: { courseId: string; verified: boolean }[];
}
/** Seat counts for one section. The backend has no source for them yet and never sends this; null counts are unknown, not zero. */
export interface Enrollment { maximum: number | null; enrolled: number | null; waitlistCapacity: number | null; waitlisted: number | null; asOf: string | null }

export const DAYS = ["MONDAY", "TUESDAY", "WEDNESDAY", "THURSDAY", "FRIDAY", "SATURDAY", "SUNDAY"] as const;
export type Day = (typeof DAYS)[number];
export interface TermsResponse { items: { term: string; name: string; catalogSnapshotDate: string | null }[] }
export interface FieldError { field: string; message: string }
export interface ProblemDetails { type: string; title: string; status: number; detail: string; instance?: string; requestId?: string; errors?: FieldError[] }
export interface TimeBlock { days: Day[]; start: string; end: string }
export interface Weighted<T> { value: T; weight: number }
export interface SchedulePreferences {
  /** `blockedTimes` forbid any overlap; `latestStart` requires every class to begin before it (it may end later). */
  hardConstraints: { requiredCourseIds: string[]; minCredits: number; maxCredits: number; blockedTimes: TimeBlock[]; latestStart?: string | null };
  softPreferences?: {
    optionalCourseIds?: Weighted<string[]>;
    earliestStart?: Weighted<string>;
    latestEnd?: Weighted<string>;
    daysOff?: Weighted<Day[]>;
    minimizeGaps?: { weight: number };
    /** Wish for at least this many minutes between classes on the same day (ranking only, never a hard rule). */
    minBreakMinutes?: Weighted<number>;
  } | null;
}
export interface GenerateRequest { term: string; preferences: SchedulePreferences; maxResults: number; includeClosedSections: boolean }
export interface ScheduleSection { crn: string; courseId: string; sectionCode: string; title: string; credits: number; meetings: { days: Day[]; start: string; end: string; location: string | null }[] }
export interface Schedule { rank: number; score: number; totalCredits: number; overload: boolean; sections: ScheduleSection[]; scoreBreakdown: Record<string, number> }
export interface GenerateResponse {
  term: string; schedules: Schedule[]; diagnostics: string[]; searchLimitReached: boolean;
  electiveAdvice: { courseId: string; status: "IN_TOP_SCHEDULE" | "IN_OTHER_SUGGESTION" | "FITS_WITH_CHANGES" | "CANNOT_FIT"; summary: string; fixes: string[]; alternativeCrns: string[] }[];
}
export interface CheckRequest { term: string; preferences: SchedulePreferences; courseIds: string[]; crns: string[]; includeClosedSections: boolean }
export interface CheckResponse extends Omit<Schedule, "rank"> {
  term: string; complete: boolean;
  issues: { type: string; severity: "CONFLICT" | "INCOMPLETE"; crns: string[]; message: string }[];
  candidates: { crn: string; courseId: string; fits: boolean; completesLecture: boolean; reasons: string[] }[];
}
export interface SuggestResponse { term: string; suggestions: ({ courseId: string; title: string } & Omit<Schedule, "rank">)[] }
/** A real catalog course the AI found for the student. It is only a suggestion: the student chooses what joins the plan. */
/** `qualifying` is one real lecture(+lab/recitation) combination that fits the student's time rules, when the catalog has one. */
export interface CourseSuggestion { courseId: string; title: string; credits: number; reason: string; qualifying?: string | null }
export interface ExtractResponse { preferences: SchedulePreferences; unresolved: string[]; warnings: string[]; suggestions: CourseSuggestion[] }
export interface ChatMessage { role: "USER" | "ASSISTANT"; text: string }
export interface ExplainResponse { explanation: string; highlights: string[] }
