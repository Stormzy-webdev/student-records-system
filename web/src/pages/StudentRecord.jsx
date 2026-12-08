import { Link, useParams } from 'react-router-dom';
import { api } from '../api.js';
import { useAsync, useTerms } from '../hooks.js';
import { Badge, Card, Empty, ErrorMessage, Loading, PageHeader } from '../components/ui.jsx';
import { dateTime, fullName, pct } from '../format.js';

function resultOf(c) {
  if (c.enrollment_status === 'Dropped') return 'Dropped';
  if (c.mark === null) return c.term_ended ? 'No mark' : 'In progress';
  return c.passed ? 'Pass' : 'Fail';
}

function TermBlock({ term, ended }) {
  const r = term.result;
  const live = term.courses.filter((c) => c.enrollment_status === 'Enrolled');
  return (
    <div className="term-block">
      <div className="term-title">
        <h3>
          {term.termCode} <span className="muted">· {term.description}</span>
        </h3>
        {r ? (
          <div className="term-stats">
            <span>
              Term avg <strong>{pct(r.term_average)}</strong>
            </span>
            <span>
              Cumulative <strong>{pct(r.cumulative_average)}</strong>
            </span>
            <span>
              Credits{' '}
              <strong>
                {r.credits_earned}/{r.credits_attempted}
              </strong>
            </span>
            <Badge>{r.academic_standing}</Badge>
          </div>
        ) : (
          <span className="muted small">
            {ended
              ? 'Not yet processed by the end-of-term batch'
              : `${live.reduce((s, c) => s + c.credits, 0)} credits enrolled`}
          </span>
        )}
      </div>
      <div className="table-wrap">
        <table className="table">
          <thead>
            <tr>
              <th>Course</th>
              <th>Title</th>
              <th>Section</th>
              <th className="num">Credits</th>
              <th className="num">Mark</th>
              <th>Result</th>
            </tr>
          </thead>
          <tbody>
            {term.courses.map((c) => (
              <tr key={c.enrollment_id} className={c.enrollment_status === 'Dropped' ? 'is-dropped' : ''}>
                <td className="mono">{c.course_code}</td>
                <td>{c.course_title}</td>
                <td>{c.section_code}</td>
                <td className="num">{c.credits}</td>
                <td className="num">{c.mark === null ? '—' : `${Number(c.mark)}%`}</td>
                <td>
                  <Badge>{resultOf({ ...c, term_ended: ended })}</Badge>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function describeChange(a) {
  const row = a.new_data ?? a.old_data;
  if (a.table_name === 'grades') {
    if (a.action === 'INSERT') return `Final mark recorded: ${Number(row.mark)}%`;
    if (a.action === 'UPDATE') return `Mark changed ${Number(a.old_data.mark)}% → ${Number(a.new_data.mark)}%`;
    return 'Mark deleted';
  }
  if (a.action === 'INSERT') return 'Enrolled';
  if (a.action === 'UPDATE') {
    return a.changed_columns
      .filter((c) => c !== 'dropped_at')
      .map((c) => `${c}: ${a.old_data[c]} → ${a.new_data[c]}`)
      .join('; ');
  }
  return 'Enrollment deleted';
}

export default function StudentRecord() {
  const { id } = useParams();
  const { data, error, loading } = useAsync(() => api.student(id), [id]);
  const { terms: allTerms, businessDate } = useTerms();

  if (loading && !data) return <Loading />;
  if (error) return <ErrorMessage error={error} />;

  const { student, transcript, audit } = data;
  const latest = transcript.find((t) => t.result)?.result;
  const earned = transcript.reduce((s, t) => s + (t.result?.credits_earned ?? 0), 0);
  const endedTerm = (code) => {
    const t = allTerms.find((x) => x.term_code === code);
    return t ? t.end_date < businessDate : false;
  };

  return (
    <>
      <PageHeader
        title={fullName(student)}
        subtitle={
          <>
            <span className="mono">{student.student_number}</span> · {student.programme} · {student.department_name}
          </>
        }
        actions={
          <>
            <Link className="btn" to="/students">
              Back to search
            </Link>
            <Link className="btn btn-primary" to={`/enroll?student=${student.student_id}`}>
              Enroll / drop
            </Link>
          </>
        }
      />

      <div className="tiles">
        <div className="tile">
          <span className="tile-label">Status</span>
          <Badge>{student.status}</Badge>
        </div>
        <div className="tile">
          <span className="tile-label">Cumulative average</span>
          <span className="tile-value">{pct(latest?.cumulative_average)}</span>
        </div>
        <div className="tile">
          <span className="tile-label">Latest standing</span>
          {latest ? <Badge>{latest.academic_standing}</Badge> : <span className="muted">—</span>}
        </div>
        <div className="tile">
          <span className="tile-label">Credits earned</span>
          <span className="tile-value">{earned}</span>
        </div>
      </div>

      <div className="grid-2">
        <Card title="Transcript" className="span-2-lg">
          {transcript.length === 0 ? (
            <Empty>No enrollments yet.</Empty>
          ) : (
            transcript.map((t) => <TermBlock key={t.termCode} term={t} ended={endedTerm(t.termCode)} />)
          )}
        </Card>

        <Card title="Personal details">
          <dl className="details">
            <dt>Student number</dt>
            <dd className="mono">{student.student_number}</dd>
            <dt>Email</dt>
            <dd>{student.email}</dd>
            <dt>Date of birth</dt>
            <dd>{student.date_of_birth}</dd>
            <dt>Programme</dt>
            <dd>{student.programme}</dd>
            <dt>Intake year</dt>
            <dd>{student.intake_year}</dd>
          </dl>
        </Card>
      </div>

      <Card
        title="Audit trail"
        actions={<span className="muted small">Enrollment and grade changes, newest first</span>}
      >
        {audit.length === 0 ? (
          <Empty>No changes recorded.</Empty>
        ) : (
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>When</th>
                  <th>Who</th>
                  <th>Record</th>
                  <th>Action</th>
                  <th>Change</th>
                </tr>
              </thead>
              <tbody>
                {audit.map((a) => (
                  <tr key={a.audit_id}>
                    <td className="nowrap">{dateTime(a.changed_at)}</td>
                    <td className="mono small">{a.changed_by}</td>
                    <td className="nowrap">
                      {a.table_name === 'grades' ? 'Grade' : 'Enrollment'} · {a.course_code} {a.section_code}{' '}
                      <span className="muted">{a.term_code}</span>
                    </td>
                    <td>
                      <code>{a.action}</code>
                    </td>
                    <td>{describeChange(a)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </>
  );
}
