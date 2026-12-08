// Enroll / drop: pick a student and a term, see current enrollments and the
// sections on offer. Every attempt is validated by the server; broken rules
// are shown inline under the row that was attempted.
import { Fragment, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { api } from '../api.js';
import { useAsync, useTerms } from '../hooks.js';
import { Badge, Card, Empty, ErrorMessage, Loading, PageHeader, RuleErrors, TermSelect } from '../components/ui.jsx';
import StudentPicker from '../components/StudentPicker.jsx';
import { fullName, schedule } from '../format.js';

function defaultTerm(terms) {
  return (terms.find((t) => t.enrollment_open) ?? terms[0])?.term_code;
}

export default function Enrollment() {
  const { terms } = useTerms();
  const [params, setParams] = useSearchParams();
  const studentId = params.get('student');
  const term = params.get('term') ?? defaultTerm(terms);
  const termInfo = terms.find((t) => t.term_code === term);

  const setParam = (key, value) => {
    const next = new URLSearchParams(params);
    if (value) next.set(key, value);
    else next.delete(key);
    setParams(next, { replace: true });
  };

  return (
    <>
      <PageHeader
        title="Enroll / drop"
        subtitle="Enrollments are checked against every business rule on the server before they are saved."
      />
      {!studentId ? (
        <Card title="1. Choose a student">
          <StudentPicker compact onSelect={(s) => setParam('student', String(s.student_id))} />
        </Card>
      ) : (
        <EnrollmentWorkspace
          key={`${studentId}-${term}`}
          studentId={studentId}
          term={term}
          termInfo={termInfo}
          onChangeStudent={() => setParam('student', null)}
          onChangeTerm={(t) => setParam('term', t)}
        />
      )}
    </>
  );
}

function EnrollmentWorkspace({ studentId, term, termInfo, onChangeStudent, onChangeTerm }) {
  const student = useAsync(() => api.student(studentId), [studentId]);
  const enrollments = useAsync(() => api.studentEnrollments(studentId, term), [studentId, term]);
  const sections = useAsync(() => api.sections(term), [term]);

  const [filter, setFilter] = useState('');
  const [pending, setPending] = useState(null); // id of the row being submitted
  const [feedback, setFeedback] = useState(null); // { key, errors?, message? } shown under a row
  const [notice, setNotice] = useState(null); // success message

  const live = useMemo(
    () => (enrollments.data?.enrollments ?? []).filter((e) => e.enrollment_status === 'Enrolled'),
    [enrollments.data],
  );
  const credits = live.reduce((s, e) => s + e.credits, 0);
  const liveSectionIds = new Set(live.map((e) => e.section_id));

  async function act(key, action, successText) {
    setPending(key);
    setFeedback(null);
    setNotice(null);
    try {
      await action();
      setNotice(successText);
      enrollments.reload();
      sections.reload();
      student.reload();
    } catch (err) {
      setFeedback({ key, errors: err.errors, message: err.message });
    } finally {
      setPending(null);
    }
  }

  if (student.loading && !student.data) return <Loading />;
  if (student.error) return <ErrorMessage error={student.error} />;
  const s = student.data.student;

  const shownSections = (sections.data?.sections ?? []).filter((sec) =>
    `${sec.course_code} ${sec.course_title}`.toLowerCase().includes(filter.trim().toLowerCase()),
  );

  const feedbackRow = (key, colSpan) =>
    feedback?.key === key && (
      <tr className="feedback-row">
        <td colSpan={colSpan}>
          {feedback.errors?.length ? (
            <RuleErrors title={feedback.message} errors={feedback.errors} />
          ) : (
            <div className="alert alert-error">{feedback.message}</div>
          )}
        </td>
      </tr>
    );

  return (
    <>
      <div className="selected-student card">
        <div>
          <div className="selected-name">
            <Link to={`/students/${s.student_id}`}>{fullName(s)}</Link> <Badge>{s.status}</Badge>
          </div>
          <div className="muted">
            <span className="mono">{s.student_number}</span> · {s.programme}
          </div>
        </div>
        <TermSelect value={term} onChange={onChangeTerm} id="enroll-term" />
        <div className="credit-meter" title="Credits currently enrolled in this term">
          <span className="tile-label">Credit load</span>
          <span className={`tile-value ${termInfo && credits > termInfo.max_credits ? 'text-red' : ''}`}>
            {credits} / {termInfo?.max_credits ?? '—'}
          </span>
        </div>
        <button className="btn" onClick={onChangeStudent}>
          Change student
        </button>
      </div>

      {termInfo && (
        <p className="muted small term-dates">
          Enrollment window {termInfo.enrollment_open_date} to {termInfo.enrollment_close_date} · Drop deadline{' '}
          {termInfo.drop_deadline} ·{' '}
          {termInfo.enrollment_open ? <Badge>Open</Badge> : <span>closed for enrollment</span>}
        </p>
      )}

      {notice && (
        <div className="alert alert-success" role="status">
          {notice}
        </div>
      )}

      <Card title={`Current enrollments · ${term}`}>
        <ErrorMessage error={enrollments.error} />
        {enrollments.data && enrollments.data.enrollments.length === 0 && <Empty>No enrollments in {term}.</Empty>}
        {enrollments.data && enrollments.data.enrollments.length > 0 && (
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>Course</th>
                  <th>Title</th>
                  <th>Section</th>
                  <th>Schedule</th>
                  <th className="num">Credits</th>
                  <th>Status</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {enrollments.data.enrollments.map((e) => {
                  const key = `drop-${e.enrollment_id}`;
                  return (
                    <Fragment key={e.enrollment_id}>
                      <tr className={e.enrollment_status === 'Dropped' ? 'is-dropped' : ''}>
                        <td className="mono">{e.course_code}</td>
                        <td>{e.course_title}</td>
                        <td>{e.section_code}</td>
                        <td className="nowrap">{schedule(e)}</td>
                        <td className="num">{e.credits}</td>
                        <td>
                          <Badge>{e.enrollment_status}</Badge>
                        </td>
                        <td className="actions">
                          {e.enrollment_status === 'Enrolled' && (
                            <button
                              className="btn btn-danger btn-sm"
                              disabled={pending !== null}
                              onClick={() =>
                                act(key, () => api.drop(e.enrollment_id), `Dropped ${e.course_code} ${e.section_code}.`)
                              }
                            >
                              {pending === key ? 'Dropping…' : 'Drop'}
                            </button>
                          )}
                        </td>
                      </tr>
                      {feedbackRow(key, 7)}
                    </Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      <Card
        title={`Sections offered · ${term}`}
        actions={
          <input
            type="search"
            className="input-sm"
            placeholder="Filter by course"
            aria-label="Filter sections by course"
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
          />
        }
      >
        <ErrorMessage error={sections.error} />
        {sections.data && shownSections.length === 0 && <Empty>No sections match.</Empty>}
        {shownSections.length > 0 && (
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>Course</th>
                  <th>Title</th>
                  <th>Section</th>
                  <th>Schedule</th>
                  <th className="num">Credits</th>
                  <th>Prerequisites</th>
                  <th className="num">Seats</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {shownSections.map((sec) => {
                  const key = `enroll-${sec.section_id}`;
                  const enrolledHere = liveSectionIds.has(sec.section_id);
                  return (
                    <Fragment key={sec.section_id}>
                      <tr>
                        <td className="mono">{sec.course_code}</td>
                        <td>{sec.course_title}</td>
                        <td>{sec.section_code}</td>
                        <td className="nowrap">{schedule(sec)}</td>
                        <td className="num">{sec.credits}</td>
                        <td className="mono small">{sec.prerequisites || <span className="muted">None</span>}</td>
                        <td className={`num ${sec.seats_available === 0 ? 'text-red' : ''}`}>
                          {sec.enrolled}/{sec.capacity}
                        </td>
                        <td className="actions">
                          {enrolledHere ? (
                            <span className="muted small">Enrolled</span>
                          ) : (
                            <button
                              className="btn btn-primary btn-sm"
                              disabled={pending !== null}
                              onClick={() =>
                                act(
                                  key,
                                  () => api.enroll(Number(studentId), sec.section_id),
                                  `Enrolled in ${sec.course_code} ${sec.section_code}.`,
                                )
                              }
                            >
                              {pending === key ? 'Checking…' : 'Enroll'}
                            </button>
                          )}
                        </td>
                      </tr>
                      {feedbackRow(key, 8)}
                    </Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </>
  );
}
