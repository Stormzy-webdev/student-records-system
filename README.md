# Student Records System

[![CI](https://github.com/Stormzy-webdev/student-records-system/actions/workflows/ci.yml/badge.svg)](https://github.com/Stormzy-webdev/student-records-system/actions/workflows/ci.yml)

A university student administration system covering the core of a student records module: a relational
PostgreSQL schema with an **effective-dated course catalogue**, **server-side enrollment rules** that
validate every enrollment and drop before it is saved, a **trigger-based audit trail**, an **end-of-term
batch process** that calculates averages and academic standing, and **operational reports** with CSV
export. It is modelled on the patterns used by enterprise ERP student systems such as PeopleSoft Campus
Solutions, built here with PostgreSQL, Node.js/Express and React.

**Live demo:** [student-records-system-one.vercel.app](https://student-records-system-one.vercel.app) &nbsp;·&nbsp; **Stack:** PostgreSQL · Node.js + Express · React (Vite) · Vitest · Vercel + Neon

![Enrollment rejected with two broken rules shown inline](docs/screenshots/03-enroll-rule-error.png)

---

## Contents

- [Try it](#try-it)
- [Schema](#schema)
- [How it works](#how-it-works): enrollment rules · effective dating · audit trail · end-of-term batch · reports
- [Concepts: mapping to enterprise ERP patterns](#concepts-mapping-to-enterprise-erp-patterns)
- [Project layout](#project-layout)
- [Run it locally](#run-it-locally) · [Tests](#tests) · [Deploy](#deploy)
- [Screenshots](#screenshots)
- [Design decisions and limits](#design-decisions-and-limits)

## Try it

The demo database holds 50 students across two intakes, 16 courses in 3 departments, and 5 terms
(2025S1 to 2026S2 are completed and graded; **2027S1 is open for enrollment**). All rules are
evaluated against the *business date* shown in the top bar.

| Scenario | Where | What happens |
| --- | --- | --- |
| Successful enrollment | Enroll / drop → **2638240** Siyabonga Cele → CSC211 **A** | Enrolled; credit load updates; audit trail records it |
| Timetable clash | Same student → MAT211 **A** (Mon/Wed 14:00) | `NO_TIMETABLE_CLASH`: overlaps CSC211 A (Mon/Wed 13:00-14:45). MAT211 **B** works |
| Section full | **2548445** Naledi Mahlangu → IFS311 A (8/8 seats) | `SECTION_HAS_CAPACITY` |
| Credit limit | **2546146** Ayesha Patel (54 credits) → MAT311 A (24) | `CREDIT_LOAD_WITHIN_MAXIMUM`: 78 > 72 |
| Already enrolled | Siyabonga Cele (after the first step) → CSC211 **B** | `NOT_ALREADY_ENROLLED_IN_COURSE` |
| Several rules at once | **2678821** Dylan Arendse (Suspended) → CSC311 A | Suspended student **and** two missing prerequisites, each listed |
| Drop deadline | 2546146 Ayesha Patel → switch term to **2026S2** → Drop | `BEFORE_DROP_DEADLINE` |
| End-of-term batch | End-of-term batch → 2026S2 → Run now | 49 students processed, standings assigned, one warning (missing mark). Re-run gives identical results |
| Batch on a term in progress | Run for 2027S1 | Run recorded with status **Error**: term has not ended |
| Reports | Reports → At-risk students / Enrollment vs capacity / … | Filter by term (and section); **Export CSV** |

## Schema

```mermaid
erDiagram
    departments ||--o{ courses : "offers"
    departments ||--o{ students : "home department"
    courses }o--o{ course_prerequisites : "course_code (validated by trigger)"
    terms ||--o{ class_sections : "scheduled in"
    courses ||--o{ class_sections : "version in effect at term start"
    students ||--o{ enrollments : "has"
    class_sections ||--o{ enrollments : "seats"
    enrollments ||--o| grades : "final mark"
    students ||--o{ term_results : "per term"
    terms ||--o{ term_results : "results for"
    batch_runs ||--o{ term_results : "produced by"
    terms ||--o{ batch_runs : "processed"
    enrollments ||--o{ audit_log : "trigger"
    grades ||--o{ audit_log : "trigger"

    departments {
        varchar department_code PK
        varchar department_name UK
        varchar faculty
    }
    terms {
        varchar term_code PK "e.g. 2026S2"
        date start_date
        date end_date
        date enrollment_open_date
        date enrollment_close_date
        date drop_deadline
        smallint max_credits "default 72"
    }
    students {
        serial student_id PK
        char student_number UK "7 digits"
        varchar first_name
        varchar last_name
        varchar email UK
        varchar programme
        varchar department_code FK
        varchar status "Active | Suspended | Withdrawn | Graduated"
    }
    courses {
        varchar course_code PK
        date effective_date PK
        varchar status "Active | Inactive"
        varchar department_code FK
        varchar title
        smallint credits
    }
    course_prerequisites {
        varchar course_code PK
        varchar prereq_course_code PK
        numeric min_mark "default 50"
    }
    class_sections {
        serial section_id PK
        varchar term_code FK
        varchar course_code
        varchar section_code "UK with term + course"
        smallint capacity
        varchar meeting_days "M T W R F"
        time start_time
        time end_time
    }
    enrollments {
        serial enrollment_id PK
        int student_id FK
        int section_id FK
        varchar status "Enrolled | Dropped"
        timestamptz enrolled_at
        timestamptz dropped_at
    }
    grades {
        serial grade_id PK
        int enrollment_id FK, UK
        numeric mark "0-100"
        boolean passed "generated: mark >= 50"
    }
    term_results {
        int student_id PK, FK
        varchar term_code PK, FK
        numeric term_average
        numeric cumulative_average
        varchar academic_standing
        int batch_run_id FK
    }
    batch_runs {
        serial run_id PK
        varchar process_name
        varchar term_code FK
        varchar status "Running | Success | Error"
        timestamptz started_at
        timestamptz finished_at
        int rows_processed
        jsonb warnings
        text error_message
    }
    audit_log {
        bigserial audit_id PK
        text table_name
        bigint record_id
        varchar action "INSERT | UPDATE | DELETE"
        text changed_by
        timestamptz changed_at
        text_array changed_columns
        jsonb old_data
        jsonb new_data
    }
```

The schema is built by seven commented migrations in [`db/migrations/`](db/migrations), applied in order by
[`scripts/migrate.js`](scripts/migrate.js). Integrity is enforced in the database as well as the application:

- **CHECK constraints** on formats and ranges (term codes, student numbers, marks 0-100, capacity, meeting days in
  weekday order, `start_time < end_time`, `status = 'Dropped'` exactly when `dropped_at` is set, date ordering on terms).
- **Partial unique indexes**: one *live* enrollment per student per section (so drop then re-enroll works), and one
  *running* batch per term.
- **Triggers** for rules a foreign key can't express: a section may only be scheduled for a course that is *Active*
  in the catalogue version in effect when the term starts.
- **Indexes** for the real access paths: trigram index for name search, partial index on live enrollments for seat
  counts, the `(course_code, effective_date)` key for effective-dated lookups.

## How it works

### Enrollment rules (save-time validation)

All rules live in one pure module, [`server/rules/enrollmentRules.js`](server/rules/enrollmentRules.js). Each rule
gets a plain context object and returns its error messages, so every rule is unit-tested with pass and fail
cases and **all** failures are reported together, not just the first.

| # | Rule id | Check |
| --- | --- | --- |
| 1 | `STUDENT_ACTIVE_TERM_OPEN` | Student status is Active and the business date is inside the term's enrollment window |
| 2 | `PREREQUISITES_MET` | Every prerequisite passed with at least its minimum mark (50%) in an earlier term; retakes count |
| 3 | `SECTION_HAS_CAPACITY` | Live enrollments < capacity |
| 4 | `NO_TIMETABLE_CLASH` | No shared weekday with overlapping times against the student's other sections that term |
| 5 | `CREDIT_LOAD_WITHIN_MAXIMUM` | Current credits + this course ≤ the term maximum (72) |
| 6 | `NOT_ALREADY_ENROLLED_IN_COURSE` | No live enrollment in any section of the same course that term |
| - | `ENROLLMENT_IS_LIVE`, `BEFORE_DROP_DEADLINE` | Drop rules: only a live enrollment, only on or before the drop deadline |

[`server/services/enrollmentService.js`](server/services/enrollmentService.js) loads the context and writes the
change **in one transaction**, after locking the student row and the section row (`SELECT … FOR UPDATE`).
Concurrent requests for the last seat therefore queue, and exactly one succeeds; an integration test fires two
simultaneous requests at a one-seat section to prove it. A rejected request writes nothing, and the API returns
`422` with one `{ rule, message }` per broken rule, which the UI shows inline under the row attempted.

### Effective dating

A course's credits and title change over time, but a 2025 transcript must keep 2025's values. So `courses` holds
**one row per course per change**, keyed by `(course_code, effective_date)`, with a `status` of Active or
Inactive. The version in effect on date *D* is the row with the greatest `effective_date <= D`:

```sql
SELECT * FROM courses
WHERE course_code = 'CSC111' AND effective_date <= :term_start
ORDER BY effective_date DESC
LIMIT 1;
```

That lookup is written once, in the views `v_section_details` / `v_enrollment_details`, and everything else (rules,
transcripts, batch, reports) reads through them using the **term start date**. The seed data uses it:

- `CSC111` was re-weighted from 12 to 16 credits from 2026, so 2025 enrollments still count 12 credits in averages.
- `CSC211` is re-weighted from 16 to 20 credits from 2027 (visible on the 2027S1 enrollment screen).
- `IFS212` was renamed from 2026; older transcripts show the old title.
- `MAT113` is Inactive from 2027, and the database refuses to schedule a 2027S1 section for it.

History is never updated in place: a change is a new row, and retiring a course is a new row with status Inactive.

### Audit trail

One generic PL/pgSQL trigger function, `audit_row_change()` ([migration 005](db/migrations/005_audit_trail.sql)),
is attached to `enrollments` and `grades`. On every INSERT, UPDATE or DELETE it writes the table, record id,
action, old and new row as JSONB, the list of changed columns, a timestamp and **who** made the change. Because
it is a trigger, nothing can change those tables without being audited, whether through the API, the batch, a
migration or psql.

*Who* comes from a transaction-local setting the application sets on each transaction
(`set_config('app.current_user', 'registrar.web', true)`), falling back to the database user. Transaction-local
means it cannot leak to another request on a pooled connection. No-op updates are not logged, and the audit
table is **append-only**: another trigger rejects UPDATE and DELETE on it. Each student record page shows that
student's audit trail.

### End-of-term batch process

```bash
npm run batch:end-of-term -- --term=2026S2
```

```text
END_OF_TERM  term=2026S2  starting...
Run #4  status=Success  rows=49  duration=0.04s
  warning: Student 2616326: no final mark for MAT112 A; excluded from averages.
  Academic Probation   6
  Dean's List          9
  Good Standing        34
```

[`server/batch/endOfTerm.js`](server/batch/endOfTerm.js) works like a scheduled background process with a process
monitor:

1. Inserts a `batch_runs` row with status **Running** and commits it at once, so the run is visible while it
   executes. A partial unique index allows one running instance per term; a second start gets a clear "already
   running" error. A run left Running by a crashed process is marked abandoned after 15 minutes.
2. In **one transaction**, deletes the term's existing `term_results` and recalculates them with a single
   set-based `INSERT … SELECT` (CTEs, no row-by-row loop):
   - **term average**: credit-weighted mean of the term's final marks, using effective-dated credits;
   - **cumulative average**: the same across all terms up to and including this one;
   - **academic standing**: *Dean's List* (term average 75%+), *Academic Probation* (below 50%), otherwise
     *Good Standing*.
3. Finishes the run as **Success** (rows processed, warnings such as missing marks) or **Error** (message).
   Because processing is one transaction, a failure leaves the previous results untouched. An integration test
   forces a failure after the DELETE and checks this. Because each run replaces the term's results, re-running is
   **idempotent**.

The CLI exits non-zero on failure so a scheduler can alert on it. The same process can be started from the UI
(End-of-term batch page), which also shows the run history.

### Reports

Each report is a SQL view ([migration 007](db/migrations/007_report_views.sql)), so it can be queried directly
in SQL. The API adds term/section filters and CSV export:

| Report | View |
| --- | --- |
| Class list per section | `v_report_class_list` |
| At-risk students (on probation, or failed 2+ courses in a term) | `v_report_at_risk` |
| Course pass rates per term | `v_report_course_pass_rates` |
| Enrollment numbers vs capacity per section | `v_report_section_capacity` |

CSV export is RFC 4180, UTF-8 with a BOM (so Excel opens it correctly), and guards against spreadsheet formula
injection by prefixing text cells that start with `=`, `+`, `-` or `@`.

## Concepts: mapping to enterprise ERP patterns

This project is **not** built in PeopleSoft and doesn't use PeopleTools. It is a stand-alone system **modelled on**
the patterns enterprise ERP student systems such as PeopleSoft Campus Solutions are built around, implemented with
open tools so each one can be read and run:

| ERP pattern | How it appears in ERP systems | How it is modelled here |
| --- | --- | --- |
| **Records / tables** | Application data defined as records (e.g. course catalogue, class sections, student enrollment, student term data) | Normalised PostgreSQL tables with keys, constraints and views (`courses`, `class_sections`, `enrollments`, `term_results`) |
| **Page / save-time validation** | Business logic that runs when a page is saved (in PeopleSoft, PeopleCode *SaveEdit*-style events) and stops the save with a message | `enrollmentRules.js`: every rule runs before the write, inside a transaction, returning a message per broken rule |
| **Effective dating** | Setup and catalogue data keyed by an effective date with an effective status; queries select the row current as of a date | `courses (course_code, effective_date, status)`; all reads resolve the version in effect at the term start |
| **Batch processes** | Background programs (in PeopleSoft, Application Engine) started from a run control and tracked in a process monitor | `npm run batch:end-of-term -- --term=…` (the `--term` parameter plays the run control) and `batch_runs` as the process monitor, with status, timings, row counts and errors |
| **Audit** | Database-level audit of sensitive records: who changed what, and when | Trigger-based `audit_log` on enrollments and grades with operator, timestamp, action and before/after images |
| **Reporting / queries** | Query tools and delivered reports such as class rosters, exported to spreadsheets | SQL report views plus report pages with CSV export |

## Project layout

```text
db/
  migrations/           001-007, numbered, commented SQL (schema, triggers, views)
  seed/reference_data.sql   departments, terms, effective-dated catalogue, prerequisites
scripts/
  migrate.js            applies pending migrations, tracked in schema_migrations
  seed.js               deterministic South African demo data + historical batch runs
  batch-end-of-term.js  CLI for the end-of-term process
server/
  app.js, server.js     Express app and local server
  db.js                 pg pool, type parsing, transaction helper (sets the audit operator)
  rules/                enrollment and drop rules (pure, unit-tested)
  services/             enrollment service (locking, context loading, writes)
  batch/                end-of-term process
  reports/              report registry and CSV writer
  routes/               HTTP routes
api/index.js            Vercel serverless entry (exports the Express app)
web/                    React (Vite) admin UI, plain CSS
tests/unit/             rules, standing thresholds, CSV
tests/integration/      PostgreSQL: rules end-to-end, locking, constraints, audit, batch, reports, HTTP
```

## Run it locally

Requires **Node.js 22.9+** and **PostgreSQL 14+**.

```bash
git clone https://github.com/Stormzy-webdev/student-records-system.git
cd student-records-system
npm install
npm --prefix web install

cp .env.example .env              # then edit DATABASE_URL (and TEST_DATABASE_URL for tests)
createdb student_records          # or create it in pgAdmin

npm run db:migrate                # build the schema
npm run db:seed                   # load the demo data
npm run dev                       # API on :3001, UI on http://localhost:5173
```

`npm run db:reset` drops and rebuilds everything from scratch. Set `BUSINESS_DATE=YYYY-MM-DD` to pin the date
the rules use (handy for demos; the default is today in South Africa).

## Tests

```bash
npm test            # all tests: unit + integration
npm run test:unit   # unit tests only (no database needed)
```

**101 tests.** Unit tests cover every enrollment and drop rule with pass and fail cases (including boundaries such
as exactly 72 credits, a mark of exactly 50, back-to-back classes), the standing thresholds and the CSV encoder.
Integration tests run against a real PostgreSQL database named by `TEST_DATABASE_URL`, which they **wipe and
re-seed**, so use a separate database. They cover each rule end to end, the last-seat race, rejected requests
writing nothing, constraints and triggers, the audit trail, batch idempotency, rollback, the single-instance
guard, crash recovery, report correctness and the HTTP layer. If `TEST_DATABASE_URL` is not set, integration tests
are skipped. GitHub Actions runs the full suite against PostgreSQL 17 on every push.

## Deploy

The live demo runs on **Vercel** (React build + the Express API as one serverless function) with a **Neon**
PostgreSQL database.

1. Create a Neon project (region: AWS Europe Central, Frankfurt, to sit next to the `fra1` function region set in
   `vercel.json`) and copy its **pooled** connection string.
2. Build and seed the database from your machine:
   `DATABASE_URL="postgres://…" npm run db:migrate && DATABASE_URL="postgres://…" npm run db:seed`
3. Import the GitHub repository in Vercel and add the environment variables `DATABASE_URL` (the Neon string) and,
   optionally, `BUSINESS_DATE` to keep the demo inside the 2027S1 enrollment window. `vercel.json` already sets
   the build command, output directory and `/api` routing.

## Screenshots

| | |
| --- | --- |
| ![Student search](docs/screenshots/01-student-search.png) Student search | ![Student record](docs/screenshots/02-student-record.png) Student record: transcript, term results, audit trail |
| ![Batch run](docs/screenshots/04-batch-run.png) End-of-term batch and run history | ![At-risk report](docs/screenshots/05-report-at-risk.png) At-risk students report |
| ![Capacity report](docs/screenshots/06-report-capacity.png) Enrollment vs capacity | ![Rule errors](docs/screenshots/03-enroll-rule-error.png) Enrollment rules shown inline |

## Design decisions and limits

- **Raw SQL, no ORM.** The schema, constraints, triggers, views and the batch calculation are plain PostgreSQL so they
  can be read and reviewed directly. Every query is parameterised.
- **Rules in the application, integrity in the database.** Business rules (with friendly messages) live in one module;
  the database independently enforces anything that must never be wrong (ranges, uniqueness, consistency, audit).
- **No authentication.** This is a demo of records processing, not of identity management. The operator recorded in
  the audit trail comes from an `X-Operator` header and defaults to `registrar.web`; a real deployment would take it
  from the signed-in session.
- **Seed data is synthetic.** Names are realistic South African names; student numbers and emails are fictional
  (`@students.example.ac.za`).
- **Public demo.** Anyone with the link can enroll and drop students in the demo database. `npm run db:reset`
  restores it.
