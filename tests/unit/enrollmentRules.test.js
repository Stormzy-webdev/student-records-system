import { describe, it, expect } from 'vitest';
import {
  ENROLLMENT_RULES,
  DROP_RULES,
  validateEnrollment,
  validateDrop,
  meetingsOverlap,
  formatSlot,
} from '../../server/rules/enrollmentRules.js';

// A context in which every rule passes. Each test changes one thing.
function validContext(overrides = {}) {
  return {
    asOf: '2026-12-08',
    student: { studentNumber: '2612345', status: 'Active' },
    term: { termCode: '2027S1', enrollmentOpenDate: '2026-11-16', enrollmentCloseDate: '2027-02-26', maxCredits: 72 },
    section: {
      sectionId: 10,
      courseCode: 'CSC211',
      sectionCode: 'A',
      credits: 20,
      capacity: 30,
      enrolledCount: 12,
      meetingDays: 'MW',
      startTime: '13:00',
      endTime: '14:45',
    },
    prerequisites: [{ courseCode: 'CSC112', minMark: 50 }],
    completedCourses: [{ courseCode: 'CSC112', bestMark: 68 }],
    currentEnrollments: [
      { sectionId: 20, courseCode: 'IFS211', sectionCode: 'A', credits: 16, meetingDays: 'F', startTime: '08:30', endTime: '11:15' },
    ],
    ...overrides,
  };
}

const rule = (id) => ENROLLMENT_RULES.find((r) => r.id === id);
const dropRule = (id) => DROP_RULES.find((r) => r.id === id);

describe('validateEnrollment', () => {
  it('accepts a request that satisfies every rule', () => {
    expect(validateEnrollment(validContext())).toEqual({ valid: true, errors: [] });
  });

  it('reports every broken rule at once, tagged with the rule id', () => {
    const ctx = validContext({
      student: { studentNumber: '2612345', status: 'Suspended' },
      completedCourses: [],
      section: { ...validContext().section, enrolledCount: 30 },
    });
    const result = validateEnrollment(ctx);
    expect(result.valid).toBe(false);
    expect(result.errors.map((e) => e.rule)).toEqual([
      'STUDENT_ACTIVE_TERM_OPEN',
      'PREREQUISITES_MET',
      'SECTION_HAS_CAPACITY',
    ]);
  });

  it('defines the six enrollment rules in a fixed order', () => {
    expect(ENROLLMENT_RULES.map((r) => r.id)).toEqual([
      'STUDENT_ACTIVE_TERM_OPEN',
      'PREREQUISITES_MET',
      'SECTION_HAS_CAPACITY',
      'NO_TIMETABLE_CLASH',
      'CREDIT_LOAD_WITHIN_MAXIMUM',
      'NOT_ALREADY_ENROLLED_IN_COURSE',
    ]);
  });
});

describe('Rule 1: student is active and the term is open for enrollment', () => {
  const r = rule('STUDENT_ACTIVE_TERM_OPEN');

  it('passes for an active student inside the enrollment window', () => {
    expect(r.check(validContext())).toEqual([]);
  });

  it('passes on the first and last day of the window (inclusive)', () => {
    expect(r.check(validContext({ asOf: '2026-11-16' }))).toEqual([]);
    expect(r.check(validContext({ asOf: '2027-02-26' }))).toEqual([]);
  });

  it.each(['Suspended', 'Withdrawn', 'Graduated'])('fails for a %s student', (status) => {
    const messages = r.check(validContext({ student: { studentNumber: '2612345', status } }));
    expect(messages).toEqual([`Student 2612345 is ${status}; only Active students may enroll.`]);
  });

  it('fails before the enrollment window opens', () => {
    expect(r.check(validContext({ asOf: '2026-11-15' }))).toEqual(['Enrollment for 2027S1 opens on 2026-11-16.']);
  });

  it('fails after the enrollment window closes', () => {
    expect(r.check(validContext({ asOf: '2027-02-27' }))).toEqual(['Enrollment for 2027S1 closed on 2027-02-26.']);
  });

  it('reports both problems when the student is inactive and the term is closed', () => {
    const ctx = validContext({ asOf: '2027-03-01', student: { studentNumber: '2612345', status: 'Suspended' } });
    expect(r.check(ctx)).toHaveLength(2);
  });
});

describe('Rule 2: prerequisites completed with a passing grade (50%+)', () => {
  const r = rule('PREREQUISITES_MET');

  it('passes when every prerequisite was passed', () => {
    expect(r.check(validContext())).toEqual([]);
  });

  it('passes with exactly the minimum mark', () => {
    expect(r.check(validContext({ completedCourses: [{ courseCode: 'CSC112', bestMark: 50 }] }))).toEqual([]);
  });

  it('passes for a course with no prerequisites', () => {
    expect(r.check(validContext({ prerequisites: [], completedCourses: [] }))).toEqual([]);
  });

  it('fails when a prerequisite was never completed', () => {
    expect(r.check(validContext({ completedCourses: [] }))).toEqual([
      'Prerequisite not met for CSC211: CSC112 must be passed with at least 50% (not completed).',
    ]);
  });

  it('fails when a prerequisite was failed', () => {
    expect(r.check(validContext({ completedCourses: [{ courseCode: 'CSC112', bestMark: 49.5 }] }))).toEqual([
      'Prerequisite not met for CSC211: CSC112 must be passed with at least 50% (best mark 49.5%).',
    ]);
  });

  it('lists each missing prerequisite separately', () => {
    const ctx = validContext({
      prerequisites: [
        { courseCode: 'CSC211', minMark: 50 },
        { courseCode: 'CSC212', minMark: 50 },
      ],
      completedCourses: [{ courseCode: 'CSC211', bestMark: 71 }],
    });
    expect(r.check(ctx)).toEqual([
      'Prerequisite not met for CSC211: CSC212 must be passed with at least 50% (not completed).',
    ]);
  });
});

describe('Rule 3: section not at capacity', () => {
  const r = rule('SECTION_HAS_CAPACITY');

  it('passes when seats are available', () => {
    expect(r.check(validContext())).toEqual([]);
  });

  it('passes when exactly one seat is left', () => {
    expect(r.check(validContext({ section: { ...validContext().section, enrolledCount: 29 } }))).toEqual([]);
  });

  it('fails when the section is full', () => {
    expect(r.check(validContext({ section: { ...validContext().section, enrolledCount: 30 } }))).toEqual([
      'Section CSC211 A is full (30/30 seats taken).',
    ]);
  });
});

describe('Rule 4: no timetable clash', () => {
  const r = rule('NO_TIMETABLE_CLASH');
  const mat211A = { sectionId: 30, courseCode: 'MAT211', sectionCode: 'A', credits: 16, meetingDays: 'MW', startTime: '14:00', endTime: '15:45' };

  it('passes when meetings are on different days', () => {
    expect(r.check(validContext())).toEqual([]);
  });

  it('passes for back-to-back meetings that only touch', () => {
    const next = { ...mat211A, startTime: '14:45', endTime: '16:30' };
    expect(r.check(validContext({ currentEnrollments: [next] }))).toEqual([]);
  });

  it('fails when a meeting overlaps on a shared day', () => {
    expect(r.check(validContext({ currentEnrollments: [mat211A] }))).toEqual([
      'Timetable clash: CSC211 A (Mon, Wed 13:00-14:45) overlaps MAT211 A (Mon, Wed 14:00-15:45).',
    ]);
  });

  it('detects a clash when only one of several days is shared', () => {
    const fridayAndWednesday = { ...mat211A, meetingDays: 'WF', startTime: '12:00', endTime: '13:30' };
    expect(r.check(validContext({ currentEnrollments: [fridayAndWednesday] }))).toHaveLength(1);
  });
});

describe('Rule 5: term credit load does not exceed the maximum', () => {
  const r = rule('CREDIT_LOAD_WITHIN_MAXIMUM');
  const enrolled = (credits) => [{ sectionId: 1, courseCode: 'CSC311', sectionCode: 'A', credits, meetingDays: 'TR', startTime: '10:30', endTime: '12:15' }];

  it('passes under the maximum', () => {
    expect(r.check(validContext())).toEqual([]);
  });

  it('passes at exactly the maximum', () => {
    expect(r.check(validContext({ currentEnrollments: enrolled(52) }))).toEqual([]);
  });

  it('fails above the maximum', () => {
    expect(r.check(validContext({ currentEnrollments: enrolled(54) }))).toEqual([
      'Credit load would be 74 credits (currently 54 + 20 for CSC211); the maximum for 2027S1 is 72.',
    ]);
  });
});

describe('Rule 6: not already enrolled in the same course this term', () => {
  const r = rule('NOT_ALREADY_ENROLLED_IN_COURSE');
  const csc211B = { sectionId: 11, courseCode: 'CSC211', sectionCode: 'B', credits: 20, meetingDays: 'TR', startTime: '15:00', endTime: '16:45' };

  it('passes when not enrolled in the course', () => {
    expect(r.check(validContext())).toEqual([]);
  });

  it('fails when enrolled in another section of the same course', () => {
    expect(r.check(validContext({ currentEnrollments: [csc211B] }))).toEqual([
      'Already enrolled in CSC211 for 2027S1 (section B).',
    ]);
  });

  it('fails when enrolled in the very same section', () => {
    const sameSection = { ...csc211B, sectionId: 10, sectionCode: 'A' };
    expect(r.check(validContext({ currentEnrollments: [sameSection] }))).toEqual([
      'Already enrolled in CSC211 for 2027S1 (section A).',
    ]);
  });
});

describe('Drop rules', () => {
  const ctx = (overrides = {}) => ({
    asOf: '2027-03-01',
    enrollment: { status: 'Enrolled', courseCode: 'CSC211', sectionCode: 'A' },
    term: { termCode: '2027S1', dropDeadline: '2027-03-12' },
    ...overrides,
  });

  it('allows a drop before the deadline', () => {
    expect(validateDrop(ctx())).toEqual({ valid: true, errors: [] });
  });

  it('allows a drop on the deadline itself', () => {
    expect(validateDrop(ctx({ asOf: '2027-03-12' })).valid).toBe(true);
  });

  it('rejects a drop after the deadline', () => {
    expect(dropRule('BEFORE_DROP_DEADLINE').check(ctx({ asOf: '2027-03-13' }))).toEqual([
      'The drop deadline for 2027S1 was 2027-03-12; CSC211 can no longer be dropped.',
    ]);
  });

  it('rejects dropping an enrollment that is already dropped', () => {
    const result = validateDrop(ctx({ enrollment: { status: 'Dropped', courseCode: 'CSC211', sectionCode: 'A' } }));
    expect(result.errors).toEqual([{ rule: 'ENROLLMENT_IS_LIVE', message: 'CSC211 A has already been dropped.' }]);
  });

  it('passes the enrollment-is-live rule for a live enrollment', () => {
    expect(dropRule('ENROLLMENT_IS_LIVE').check(ctx())).toEqual([]);
  });
});

describe('timetable helpers', () => {
  it('formats a meeting slot with day names', () => {
    expect(formatSlot({ meetingDays: 'TR', startTime: '08:30:00', endTime: '10:15:00' })).toBe('Tue, Thu 08:30-10:15');
  });

  it('treats a meeting as overlapping itself', () => {
    const a = { meetingDays: 'F', startTime: '08:30', endTime: '11:15' };
    expect(meetingsOverlap(a, a)).toBe(true);
  });

  it('normalises HH:MM:SS from the database before comparing', () => {
    const a = { meetingDays: 'M', startTime: '09:00:00', endTime: '10:00:00' };
    const b = { meetingDays: 'M', startTime: '09:30', endTime: '11:00' };
    expect(meetingsOverlap(a, b)).toBe(true);
  });
});
