// =============================================================================
// Enrollment and drop rules
// -----------------------------------------------------------------------------
// The equivalent of save-time validation: every rule runs before an
// enrollment or drop is written, and the request is rejected with a clear
// message per broken rule.
//
// This module is PURE: it receives a plain-object "context" (loaded by
// server/services/enrollmentService.js inside a locked transaction) and
// returns the list of violations. No database access here, so each rule can be
// unit-tested directly with pass and fail cases.
//
// All rules are evaluated, not just the first failing one, so a registrar
// sees every problem with a request at once.
// =============================================================================

export const PASS_MARK = 50;

const DAY_NAMES = { M: 'Mon', T: 'Tue', W: 'Wed', R: 'Thu', F: 'Fri' };

/** 'MW' -> 'Mon, Wed' */
export function formatDays(meetingDays) {
  return [...meetingDays].map((d) => DAY_NAMES[d] ?? d).join(', ');
}

/** '08:30:00' or '08:30' -> '08:30' */
export const hhmm = (time) => String(time).slice(0, 5);

export function formatSlot(s) {
  return `${formatDays(s.meetingDays)} ${hhmm(s.startTime)}-${hhmm(s.endTime)}`;
}

/** Two meetings clash if they share a weekday and their times overlap. */
export function meetingsOverlap(a, b) {
  const shareDay = [...a.meetingDays].some((d) => b.meetingDays.includes(d));
  return shareDay && hhmm(a.startTime) < hhmm(b.endTime) && hhmm(b.startTime) < hhmm(a.endTime);
}

/**
 * Context expected by the enrollment rules:
 * {
 *   asOf: 'YYYY-MM-DD',                                  // business date
 *   student: { studentNumber, status },
 *   term: { termCode, enrollmentOpenDate, enrollmentCloseDate, maxCredits },
 *   section: { sectionId, courseCode, sectionCode, credits, capacity,
 *              enrolledCount, meetingDays, startTime, endTime },
 *   prerequisites: [{ courseCode, minMark }],            // for section.courseCode
 *   completedCourses: [{ courseCode, bestMark }],        // graded, earlier terms
 *   currentEnrollments: [{ sectionId, courseCode, sectionCode, credits,
 *                          meetingDays, startTime, endTime }]  // live, same term
 * }
 * Each rule returns an array of messages (empty = rule passed).
 */
export const ENROLLMENT_RULES = [
  {
    id: 'STUDENT_ACTIVE_TERM_OPEN',
    description: 'Student is active and the term is open for enrollment',
    check({ student, term, asOf }) {
      const messages = [];
      if (student.status !== 'Active') {
        messages.push(`Student ${student.studentNumber} is ${student.status}; only Active students may enroll.`);
      }
      if (asOf < term.enrollmentOpenDate) {
        messages.push(`Enrollment for ${term.termCode} opens on ${term.enrollmentOpenDate}.`);
      } else if (asOf > term.enrollmentCloseDate) {
        messages.push(`Enrollment for ${term.termCode} closed on ${term.enrollmentCloseDate}.`);
      }
      return messages;
    },
  },
  {
    id: 'PREREQUISITES_MET',
    description: `Prerequisites completed with a passing grade (${PASS_MARK}%+)`,
    check({ section, prerequisites, completedCourses }) {
      const best = new Map(completedCourses.map((c) => [c.courseCode, c.bestMark]));
      return prerequisites
        .filter((p) => !(best.get(p.courseCode) >= p.minMark))
        .map((p) => {
          const mark = best.get(p.courseCode);
          const detail = mark === undefined ? 'not completed' : `best mark ${mark}%`;
          return `Prerequisite not met for ${section.courseCode}: ${p.courseCode} must be passed with at least ${p.minMark}% (${detail}).`;
        });
    },
  },
  {
    id: 'SECTION_HAS_CAPACITY',
    description: 'Section is not at capacity',
    check({ section }) {
      return section.enrolledCount >= section.capacity
        ? [`Section ${section.courseCode} ${section.sectionCode} is full (${section.enrolledCount}/${section.capacity} seats taken).`]
        : [];
    },
  },
  {
    id: 'NO_TIMETABLE_CLASH',
    description: "No timetable clash with the student's other sections",
    check({ section, currentEnrollments }) {
      return currentEnrollments
        .filter((e) => e.sectionId !== section.sectionId && meetingsOverlap(e, section))
        .map(
          (e) =>
            `Timetable clash: ${section.courseCode} ${section.sectionCode} (${formatSlot(section)}) overlaps ${e.courseCode} ${e.sectionCode} (${formatSlot(e)}).`,
        );
    },
  },
  {
    id: 'CREDIT_LOAD_WITHIN_MAXIMUM',
    description: 'Term credit load does not exceed the maximum',
    check({ section, term, currentEnrollments }) {
      const current = currentEnrollments.reduce((sum, e) => sum + e.credits, 0);
      const total = current + section.credits;
      return total > term.maxCredits
        ? [`Credit load would be ${total} credits (currently ${current} + ${section.credits} for ${section.courseCode}); the maximum for ${term.termCode} is ${term.maxCredits}.`]
        : [];
    },
  },
  {
    id: 'NOT_ALREADY_ENROLLED_IN_COURSE',
    description: 'Not already enrolled in the same course this term',
    check({ section, term, currentEnrollments }) {
      const existing = currentEnrollments.find((e) => e.courseCode === section.courseCode);
      return existing
        ? [`Already enrolled in ${existing.courseCode} for ${term.termCode} (section ${existing.sectionCode}).`]
        : [];
    },
  },
];

function runRules(rules, ctx) {
  const errors = rules.flatMap((rule) => rule.check(ctx).map((message) => ({ rule: rule.id, message })));
  return { valid: errors.length === 0, errors };
}

export function validateEnrollment(ctx) {
  return runRules(ENROLLMENT_RULES, ctx);
}

/**
 * Context expected by the drop rules:
 * { asOf, enrollment: { status, courseCode, sectionCode }, term: { termCode, dropDeadline } }
 */
export const DROP_RULES = [
  {
    id: 'ENROLLMENT_IS_LIVE',
    description: 'Only a live (Enrolled) enrollment can be dropped',
    check({ enrollment }) {
      return enrollment.status !== 'Enrolled'
        ? [`${enrollment.courseCode} ${enrollment.sectionCode} has already been dropped.`]
        : [];
    },
  },
  {
    id: 'BEFORE_DROP_DEADLINE',
    description: "Drop only on or before the term's drop deadline",
    check({ enrollment, term, asOf }) {
      return asOf > term.dropDeadline
        ? [`The drop deadline for ${term.termCode} was ${term.dropDeadline}; ${enrollment.courseCode} can no longer be dropped.`]
        : [];
    },
  },
];

export function validateDrop(ctx) {
  return runRules(DROP_RULES, ctx);
}
