import { migrate } from '../../scripts/migrate.js';
import { seed } from '../../scripts/seed.js';
import { query } from '../../server/db.js';

export const hasTestDatabase = Boolean(process.env.TEST_DATABASE_URL);

const quiet = () => {};

/** Drops and rebuilds the test database from the migrations and seed. */
export async function resetDatabase() {
  await migrate({ reset: true, log: quiet });
  await seed({ log: quiet });
}

export async function one(sql, params) {
  const { rows } = await query(sql, params);
  return rows[0];
}

export async function all(sql, params) {
  return (await query(sql, params)).rows;
}

/** Live 2027S1 section id for a course/section, e.g. section('CSC211', 'A'). */
export async function section(courseCode, sectionCode, termCode = '2027S1') {
  const row = await one(
    'SELECT section_id FROM class_sections WHERE term_code = $1 AND course_code = $2 AND section_code = $3',
    [termCode, courseCode, sectionCode],
  );
  return row.section_id;
}
