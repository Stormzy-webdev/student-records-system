// Loads demo data: reference data from db/seed/reference_data.sql, then a
// deterministic, realistic student body generated here:
//   * 50 students in two intakes (2025 and 2026)
//   * class sections for five terms, with timetable slots and capacities
//   * enrollments that respect prerequisites, timetables and credit limits
//   * final marks for every completed term (with a few drops and one
//     outstanding mark, so the batch process has something to warn about)
//   * pre-enrollments for the open term 2027S1, including one full section
//
// The same pseudo-random seed always produces the same data, so screenshots,
// README examples and tests stay stable.
//
//   npm run db:seed
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { withTransaction, closePool } from '../server/db.js';
import { runEndOfTerm } from '../server/batch/endOfTerm.js';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const OPERATOR = 'data-conversion';
const HISTORICAL_BATCH_TERMS = ['2025S1', '2025S2', '2026S1'];

// ---------------------------------------------------------------------------
// Deterministic randomness
// ---------------------------------------------------------------------------
function mulberry32(seed) {
  return function next() {
    seed |= 0;
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const rand = mulberry32(20260208);
const randInt = (min, max) => min + Math.floor(rand() * (max - min + 1));
function randNormal(mean, sd) {
  const u = 1 - rand();
  const v = rand();
  return mean + sd * Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
}

function addDays(isoDate, days) {
  const d = new Date(`${isoDate}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

// ---------------------------------------------------------------------------
// Students
// ---------------------------------------------------------------------------
// [first, last, programme key, ability override?]
const INTAKE_2025 = [
  ['Thandiwe', 'Mokoena', 'CS'], ['Liam', 'van der Merwe', 'CS'], ['Ayesha', 'Patel', 'CS', 82],
  ['Sipho', 'Ndlovu', 'IS'], ['Lerato', 'Dlamini', 'IS'], ['Ruan', 'Botha', 'CS', 44],
  ['Zanele', 'Khumalo', 'MS'], ['Mohammed', 'Davids', 'CS'], ['Naledi', 'Mahlangu', 'MS', 78],
  ['Jaco', 'Pretorius', 'IS'], ['Priya', 'Naidoo', 'CS'], ['Kagiso', 'Molefe', 'IS'],
  ['Anele', 'Mthembu', 'CS'], ['Chloe', 'Jacobs', 'IS'], ['Bongani', 'Zulu', 'MS', 49],
  ['Fatima', 'Isaacs', 'IS'], ['Pieter', 'du Plessis', 'CS'], ['Nomvula', 'Sithole', 'IS'],
  ['Ethan', 'Adams', 'CS'], ['Lindiwe', 'Nkosi', 'MS'], ['Tariq', 'Hendricks', 'IS'], ['Mpho', 'Radebe', 'CS'],
];
const INTAKE_2026 = [
  ['Siyabonga', 'Cele', 'CS'], ['Megan', 'Petersen', 'IS'], ['Keegan', 'Williams', 'CS', 43],
  ['Nandi', 'Mabaso', 'MS'], ['Yusuf', 'Abrahams', 'CS'], ['Karabo', 'Sebola', 'IS'],
  ['Amahle', 'Gumede', 'CS'], ['Riaan', 'Venter', 'MS'], ['Kavitha', 'Govender', 'CS', 79],
  ['Lwazi', 'Ngcobo', 'CS', 81], ['Simone', 'February', 'IS'], ['Thabo', 'Mofokeng', 'CS'],
  ['Ilze', 'Steyn', 'MS'], ['Ziyaad', 'Salie', 'CS'], ['Palesa', 'Tshabalala', 'IS'],
  ['Aiden', 'September', 'CS'], ['Unathi', 'Qwabe', 'IS'], ['Shireen', 'Moosa', 'MS'],
  ['Tumelo', 'Maseko', 'CS', 47], ['Inga', 'Bekker', 'IS'], ['Sizwe', 'Mkhize', 'CS'],
  ['Leah', 'Fortuin', 'IS'], ['Neo', 'Masilela', 'MS'], ['Rashied', 'Kamaar', 'CS'],
  ['Busisiwe', 'Hlongwane', 'IS'], ['Dylan', 'Arendse', 'CS'], ['Odwa', 'Mahlati', 'MS'], ['Jessica', 'Coetzee', 'IS'],
];
const PROGRAMMES = {
  CS: ['BSc Computer Science', 'CSC'],
  MS: ['BSc Mathematical Sciences', 'MAT'],
  IS: ['BCom Information Systems', 'IFS'],
};
// Status changes recorded by the registrar (by full name).
const STATUS_OVERRIDES = {
  'Ruan Botha': 'Suspended',       // excluded after repeated poor results
  'Dylan Arendse': 'Suspended',    // disciplinary suspension
  'Simone February': 'Withdrawn',  // withdrew after 2026 Semester 1
};

function buildStudents() {
  const students = [];
  const usedNumbers = new Set();
  const cohorts = [
    [2025, INTAKE_2025],
    [2026, INTAKE_2026],
  ];
  for (const [intakeYear, people] of cohorts) {
    for (const [first, last, prog, ability] of people) {
      let number;
      do {
        number = `${String(intakeYear).slice(2)}${randInt(10000, 99999)}`;
      } while (usedNumbers.has(number));
      usedNumbers.add(number);
      const fullName = `${first} ${last}`;
      const emailLocal = `${first}.${last}`.toLowerCase().replace(/[^a-z.]/g, '');
      students.push({
        student_id: students.length + 1,
        student_number: number,
        first_name: first,
        last_name: last,
        email: `${emailLocal}@students.example.ac.za`,
        date_of_birth: `${intakeYear - 19 + randInt(0, 1)}-${String(randInt(1, 12)).padStart(2, '0')}-${String(randInt(1, 28)).padStart(2, '0')}`,
        programme: PROGRAMMES[prog][0],
        department_code: PROGRAMMES[prog][1],
        intake_year: intakeYear,
        status: STATUS_OVERRIDES[fullName] ?? 'Active',
        // Not stored: drives generated marks.
        ability: ability ?? Math.min(85, Math.max(48, randNormal(64, 9))),
        fullName,
      });
    }
  }
  return students;
}

// ---------------------------------------------------------------------------
// Class sections (timetable plan per term)
// ---------------------------------------------------------------------------
// [course, section, days, start, end, capacity, venue, lecturer]
const S1_FIRST_YEAR = [
  ['CSC111', 'A', 'MW', '08:30', '10:15', 60, 'Science Learning Centre 1', 'Dr A. Jacobs'],
  ['MAT111', 'A', 'TR', '08:30', '10:15', 60, 'Science Learning Centre 2', 'Prof. T. Mvelase'],
  ['IFS111', 'A', 'MW', '10:30', '12:15', 60, 'EMS Lecture Hall 1', 'Ms R. Davids'],
  ['MAT113', 'A', 'TR', '10:30', '12:15', 60, 'Science Learning Centre 2', 'Dr K. Naidoo'],
];
const S1_SECOND_YEAR = [
  ['CSC211', 'A', 'MW', '13:00', '14:45', 40, 'Computer Science Lab 3', 'Mr J. Smit'],
  ['MAT211', 'A', 'TR', '13:00', '14:45', 40, 'Mathematics Building 101', 'Dr L. Mokoena'],
  ['IFS211', 'A', 'F', '08:30', '11:15', 40, 'EMS Lecture Hall 3', 'Dr S. Abrahams'],
];
const S2_FIRST_YEAR = [
  ['CSC112', 'A', 'MW', '08:30', '10:15', 60, 'Science Learning Centre 1', 'Dr A. Jacobs'],
  ['MAT112', 'A', 'TR', '08:30', '10:15', 60, 'Science Learning Centre 2', 'Prof. T. Mvelase'],
  ['IFS112', 'A', 'MW', '10:30', '12:15', 60, 'EMS Lecture Hall 1', 'Ms R. Davids'],
];
const S2_SECOND_YEAR = [
  ['CSC212', 'A', 'MW', '13:00', '14:45', 40, 'Computer Science Lab 3', 'Dr P. Dlamini'],
  ['MAT212', 'A', 'TR', '13:00', '14:45', 40, 'Mathematics Building 101', 'Dr K. Naidoo'],
  ['IFS212', 'A', 'F', '08:30', '11:15', 40, 'EMS Lecture Hall 3', 'Dr S. Abrahams'],
];
// The open term is deliberately interesting for the enrollment rules:
// CSC211 A and MAT211 A overlap on Mon/Wed 14:00-14:45 (timetable clash),
// IFS311 A is small and gets filled to capacity, and there are B sections
// as clash-free alternatives.
const TERM_2027S1 = [
  ['CSC111', 'A', 'MW', '08:30', '10:15', 60, 'Science Learning Centre 1', 'Dr A. Jacobs'],
  ['MAT111', 'A', 'TR', '08:30', '10:15', 60, 'Science Learning Centre 2', 'Prof. T. Mvelase'],
  ['IFS111', 'A', 'MW', '10:30', '12:15', 60, 'EMS Lecture Hall 1', 'Ms R. Davids'],
  ['CSC211', 'A', 'MW', '13:00', '14:45', 30, 'Computer Science Lab 3', 'Mr J. Smit'],
  ['CSC211', 'B', 'TR', '15:00', '16:45', 25, 'Computer Science Lab 2', 'Mr J. Smit'],
  ['MAT211', 'A', 'MW', '14:00', '15:45', 30, 'Mathematics Building 101', 'Dr L. Mokoena'],
  ['MAT211', 'B', 'TR', '13:00', '14:45', 30, 'Mathematics Building 102', 'Dr L. Mokoena'],
  ['IFS211', 'A', 'F', '08:30', '11:15', 35, 'EMS Lecture Hall 3', 'Dr S. Abrahams'],
  ['CSC311', 'A', 'TR', '10:30', '12:15', 30, 'Computer Science Lab 1', 'Prof. M. Isaacs'],
  ['MAT311', 'A', 'F', '13:00', '15:45', 25, 'Mathematics Building 204', 'Dr K. Naidoo'],
  ['IFS311', 'A', 'MW', '15:00', '16:45', 8, 'EMS Seminar Room 2', 'Dr S. Abrahams'],
];
const SECTION_PLAN = {
  '2025S1': S1_FIRST_YEAR,
  '2025S2': S2_FIRST_YEAR,
  '2026S1': [...S1_FIRST_YEAR, ...S1_SECOND_YEAR],
  '2026S2': [...S2_FIRST_YEAR, ...S2_SECOND_YEAR],
  '2027S1': TERM_2027S1,
};

// Curriculum: which courses each intake takes in each completed term.
const CURRICULUM = {
  2025: {
    '2025S1': ['CSC111', 'MAT111', 'IFS111', 'MAT113'],
    '2025S2': ['CSC112', 'MAT112', 'IFS112'],
    '2026S1': ['CSC211', 'MAT211', 'IFS211'],
    '2026S2': ['CSC212', 'MAT212', 'IFS212'],
    '2027S1': ['CSC311', 'IFS311', 'MAT311'],
  },
  2026: {
    '2026S1': ['CSC111', 'MAT111', 'IFS111', 'MAT113'],
    '2026S2': ['CSC112', 'MAT112', 'IFS112'],
    '2027S1': ['CSC211', 'MAT211', 'IFS211'],
  },
};
// Small, consistent difficulty differences between departments.
const DIFFICULTY = { CSC: 0, MAT: -4, IFS: 3 };

const overlaps = (a, b) =>
  [...a.meeting_days].some((d) => b.meeting_days.includes(d)) &&
  a.start_time < b.end_time &&
  b.start_time < a.end_time;

// ---------------------------------------------------------------------------
// Generation
// ---------------------------------------------------------------------------
function generate({ terms, creditsByTermCourse, prereqs }) {
  const students = buildStudents();

  const sections = [];
  for (const term of terms) {
    for (const [course, sec, days, start, end, cap, venue, lecturer] of SECTION_PLAN[term.term_code] ?? []) {
      sections.push({
        section_id: sections.length + 1,
        term_code: term.term_code,
        course_code: course,
        section_code: sec,
        capacity: cap,
        meeting_days: days,
        start_time: start,
        end_time: end,
        venue,
        lecturer,
      });
    }
  }

  const enrollments = [];
  const grades = [];
  const seatsTaken = new Map(); // section_id -> count
  const best = new Map();       // student_id -> Map(course -> best mark) from graded terms

  const lastGradedTerm = '2026S2';
  const openTerm = '2027S1';

  for (const term of terms) {
    const isOpenTerm = term.term_code === openTerm;
    const termSections = sections.filter((s) => s.term_code === term.term_code);

    // In the open term, fill the third-year sections first so the small
    // IFS311 section ends up full.
    const ordered = isOpenTerm
      ? [...students].sort((a, b) => a.intake_year - b.intake_year || a.student_id - b.student_id)
      : students;

    for (const st of ordered) {
      const plan = CURRICULUM[st.intake_year]?.[term.term_code];
      if (!plan) continue;
      if (st.status === 'Withdrawn' && term.term_code > '2026S1') continue;
      if (isOpenTerm && st.status !== 'Active') continue;
      // Not everyone has registered for the open term yet.
      if (isOpenTerm && rand() > 0.7) continue;

      const passed = best.get(st.student_id) ?? new Map();
      best.set(st.student_id, passed);

      // Repeat any failed course that is offered this term, then the plan.
      const retakes = termSections
        .map((s) => s.course_code)
        .filter((c) => passed.has(c) && passed.get(c) < 50);
      const wanted = [...new Set([...retakes, ...plan])];

      const mine = []; // sections taken this term
      for (const course of wanted) {
        if ((passed.get(course) ?? -1) >= 50) continue;
        const need = prereqs.filter((p) => p.course_code === course);
        if (need.some((p) => (passed.get(p.prereq_course_code) ?? -1) < p.min_mark)) continue;
        const credits = creditsByTermCourse.get(`${term.term_code}|${course}`);
        if (credits === undefined) continue; // not offered / inactive
        const load = mine.reduce((sum, s) => sum + creditsByTermCourse.get(`${term.term_code}|${s.course_code}`), 0);
        if (load + credits > term.max_credits) continue;
        const section = termSections.find(
          (s) =>
            s.course_code === course &&
            (seatsTaken.get(s.section_id) ?? 0) < s.capacity &&
            !mine.some((m) => overlaps(m, s)),
        );
        if (!section) continue;

        mine.push(section);
        seatsTaken.set(section.section_id, (seatsTaken.get(section.section_id) ?? 0) + 1);
        const enrollment = {
          enrollment_id: enrollments.length + 1,
          student_id: st.student_id,
          section_id: section.section_id,
          status: 'Enrolled',
          // Registered in the first two weeks of the window (always in the past,
          // so an enrollment is never dated after a later drop).
          enrolled_at: `${addDays(term.enrollment_open_date, randInt(0, 14))}T09:${String(randInt(0, 59)).padStart(2, '0')}:00+02:00`,
          dropped_at: null,
        };
        enrollments.push(enrollment);

        if (term.term_code <= lastGradedTerm) {
          const dept = course.slice(0, 3);
          const mark = Math.round(Math.min(98, Math.max(12, randNormal(st.ability + DIFFICULTY[dept], 8))));
          grades.push({
            enrollment_id: enrollment.enrollment_id,
            mark,
            graded_at: `${addDays(term.end_date, 12)}T16:00:00+02:00`,
            graded_by: `marks-upload:${dept}`,
          });
          passed.set(course, Math.max(passed.get(course) ?? 0, mark));
        }
      }
    }
  }

  // A few historical drops: the student left the course before the drop
  // deadline, so there is no mark.
  const dropTargets = enrollments.filter((e) => {
    const s = sections[e.section_id - 1];
    return s.term_code === '2026S1' || s.term_code === '2025S2';
  });
  for (const e of [dropTargets[7], dropTargets[33], dropTargets[61], dropTargets[90]].filter(Boolean)) {
    const term = terms.find((t) => t.term_code === sections[e.section_id - 1].term_code);
    e.status = 'Dropped';
    e.dropped_at = `${addDays(term.drop_deadline, -3)}T11:20:00+02:00`;
    const gi = grades.findIndex((g) => g.enrollment_id === e.enrollment_id);
    if (gi >= 0) grades.splice(gi, 1);
  }

  // One outstanding mark in 2026S2 (lecturer has not submitted it yet): the
  // end-of-term batch reports it as a warning.
  const megan = students.find((s) => s.fullName === 'Megan Petersen');
  const pending = enrollments.find(
    (e) => e.student_id === megan.student_id && sections[e.section_id - 1].course_code === 'MAT112',
  );
  if (pending) {
    const gi = grades.findIndex((g) => g.enrollment_id === pending.enrollment_id);
    if (gi >= 0) grades.splice(gi, 1);
  }

  return { students, sections, enrollments, grades };
}

// ---------------------------------------------------------------------------
// Load
// ---------------------------------------------------------------------------
const TABLES = [
  'audit_log', 'term_results', 'batch_runs', 'grades', 'enrollments', 'class_sections',
  'course_prerequisites', 'courses', 'students', 'terms', 'departments',
];

function strip(rows, keys) {
  return rows.map((r) => Object.fromEntries(keys.map((k) => [k, r[k]])));
}

export async function seed({ log = console.log } = {}) {
  const referenceSql = await readFile(path.join(ROOT, 'db', 'seed', 'reference_data.sql'), 'utf8');

  const counts = await withTransaction(
    async (db) => {
      await db.query(`TRUNCATE ${TABLES.join(', ')} RESTART IDENTITY CASCADE`);
      await db.query(referenceSql);

      const { rows: terms } = await db.query('SELECT * FROM terms ORDER BY start_date');
      // Credits of each ACTIVE course version in effect at each term's start:
      // the generator uses the same effective-dating rule as the application.
      const { rows: offered } = await db.query(`
        SELECT t.term_code, c.course_code, c.credits
        FROM terms t
        CROSS JOIN (SELECT DISTINCT course_code FROM courses) codes
        CROSS JOIN LATERAL course_as_of(codes.course_code, t.start_date) c
        WHERE c.status = 'Active'`);
      const creditsByTermCourse = new Map(offered.map((r) => [`${r.term_code}|${r.course_code}`, r.credits]));
      const { rows: prereqs } = await db.query('SELECT * FROM course_prerequisites');

      const data = generate({ terms, creditsByTermCourse, prereqs });

      // Bulk-insert each table from one JSON parameter (a single round trip,
      // which matters against a remote database).
      await db.query(
        `INSERT INTO students (student_id, student_number, first_name, last_name, email, date_of_birth,
                               programme, department_code, intake_year, status)
         SELECT * FROM jsonb_to_recordset($1::jsonb) AS x(
           student_id int, student_number char(7), first_name varchar, last_name varchar, email varchar,
           date_of_birth date, programme varchar, department_code varchar, intake_year smallint, status varchar)`,
        [JSON.stringify(strip(data.students, [
          'student_id', 'student_number', 'first_name', 'last_name', 'email', 'date_of_birth',
          'programme', 'department_code', 'intake_year', 'status',
        ]))],
      );
      await db.query(
        `INSERT INTO class_sections (section_id, term_code, course_code, section_code, capacity,
                                     meeting_days, start_time, end_time, venue, lecturer)
         SELECT * FROM jsonb_to_recordset($1::jsonb) AS x(
           section_id int, term_code varchar, course_code varchar, section_code varchar, capacity smallint,
           meeting_days varchar, start_time time, end_time time, venue varchar, lecturer varchar)`,
        [JSON.stringify(data.sections)],
      );
      await db.query(
        `INSERT INTO enrollments (enrollment_id, student_id, section_id, status, enrolled_at, dropped_at)
         SELECT * FROM jsonb_to_recordset($1::jsonb) AS x(
           enrollment_id int, student_id int, section_id int, status varchar,
           enrolled_at timestamptz, dropped_at timestamptz)`,
        [JSON.stringify(data.enrollments)],
      );
      await db.query(
        `INSERT INTO grades (enrollment_id, mark, graded_at, graded_by)
         SELECT * FROM jsonb_to_recordset($1::jsonb) AS x(
           enrollment_id int, mark numeric, graded_at timestamptz, graded_by varchar)`,
        [JSON.stringify(data.grades)],
      );

      // Explicit ids were inserted, so move the sequences past them.
      for (const [table, col] of [['students', 'student_id'], ['class_sections', 'section_id'], ['enrollments', 'enrollment_id']]) {
        await db.query(`SELECT setval(pg_get_serial_sequence('${table}', '${col}'), (SELECT max(${col}) FROM ${table}))`);
      }

      return {
        students: data.students.length,
        sections: data.sections.length,
        enrollments: data.enrollments.length,
        grades: data.grades.length,
      };
    },
    { operator: OPERATOR },
  );

  // Historical standings: run the end-of-term process for the earlier terms.
  // 2026S2 is left unprocessed so the batch can be demonstrated on it.
  for (const termCode of HISTORICAL_BATCH_TERMS) {
    const run = await runEndOfTerm({ termCode, triggeredBy: OPERATOR });
    if (run.status !== 'Success') throw new Error(`Seed batch for ${termCode} failed: ${run.error_message}`);
  }

  log(`Seeded ${counts.students} students, ${counts.sections} sections, ${counts.enrollments} enrollments, ${counts.grades} grades.`);
  return counts;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  seed()
    .catch((err) => {
      console.error(err);
      process.exitCode = 1;
    })
    .finally(closePool);
}

