// One page component renders every report from its column definitions.
import { useState } from 'react';
import { useParams } from 'react-router-dom';
import { api } from '../api.js';
import { useAsync, useTerms } from '../hooks.js';
import { Badge, Card, Empty, ErrorMessage, Loading, PageHeader, TermSelect } from '../components/ui.jsx';
import { dateTime, days, time } from '../format.js';

const BADGE_COLUMNS = new Set(['academic_standing', 'seat_status']);
const NUMERIC =
  /(_pct|_mark|_average|credits|capacity|enrolled|seats_available|students_graded|passed|failed|courses_failed)$/;

function formatCell(key, value) {
  if (value === null || value === undefined || value === '') return <span className="muted">—</span>;
  if (BADGE_COLUMNS.has(key)) return <Badge>{value}</Badge>;
  if (key === 'meeting_days') return days(value);
  if (key === 'start_time' || key === 'end_time') return time(value);
  if (key === 'enrolled_at') return dateTime(value);
  if (key.endsWith('_pct')) return `${Number(value).toFixed(1)}%`;
  if (key.endsWith('_average')) return Number(value).toFixed(1);
  return String(value);
}

export default function Report() {
  const { reportId } = useParams();
  const catalogue = useAsync(() => api.reports(), []);
  const meta = catalogue.data?.reports.find((r) => r.id === reportId);
  if (catalogue.loading) return <Loading />;
  if (catalogue.error) return <ErrorMessage error={catalogue.error} />;
  if (!meta) return <ErrorMessage error={{ message: `Unknown report "${reportId}".` }} />;
  return <ReportView key={reportId} meta={meta} />;
}

function ReportView({ meta }) {
  const { terms } = useTerms();
  // Reports about results default to the latest term that has ended; seat
  // reports default to the open term.
  const defaultTerm =
    meta.id === 'class-list' || meta.id === 'capacity'
      ? (terms.find((t) => t.enrollment_open) ?? terms[0])?.term_code
      : (terms.find((t) => t.ended) ?? terms[0])?.term_code;
  const [term, setTerm] = useState(defaultTerm);
  const [section, setSection] = useState('');

  const sections = useAsync(
    () => (meta.sectionFilter && term ? api.sections(term) : Promise.resolve(null)),
    [meta.sectionFilter, term],
  );

  const params = { term, section: meta.sectionFilter ? section : undefined };
  const report = useAsync(() => api.report(meta.id, params), [meta.id, term, section]);
  const rows = report.data?.rows ?? [];

  return (
    <>
      <PageHeader
        title={meta.title}
        subtitle={meta.description}
        actions={
          <a className="btn" href={api.reportCsvUrl(meta.id, params)} download>
            Export CSV
          </a>
        }
      />
      <Card>
        <div className="filters">
          <TermSelect
            value={term}
            onChange={(t) => {
              setTerm(t);
              setSection('');
            }}
            allowAll={!meta.termRequired}
            id="report-term"
          />
          {meta.sectionFilter && (
            <label className="field" htmlFor="report-section">
              <span>Section</span>
              <select id="report-section" value={section} onChange={(e) => setSection(e.target.value)}>
                <option value="">All sections</option>
                {(sections.data?.sections ?? []).map((s) => (
                  <option key={s.section_id} value={s.section_id}>
                    {s.course_code} {s.section_code} · {s.course_title} ({s.enrolled}/{s.capacity})
                  </option>
                ))}
              </select>
            </label>
          )}
          <span className="muted small row-count">{report.loading ? 'Loading…' : `${rows.length} row(s)`}</span>
        </div>

        <ErrorMessage error={report.error} />
        {!report.loading && !report.error && rows.length === 0 && <Empty>No rows for this selection.</Empty>}
        {rows.length > 0 && (
          <div className="table-wrap">
            <table className={`table ${report.loading ? 'is-stale' : ''}`}>
              <thead>
                <tr>
                  {meta.columns.map((c) => (
                    <th key={c.key} className={NUMERIC.test(c.key) ? 'num' : ''}>
                      {c.label}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {rows.map((row, i) => (
                  <tr key={i}>
                    {meta.columns.map((c) => (
                      <td
                        key={c.key}
                        className={`${NUMERIC.test(c.key) ? 'num' : ''} ${c.key.endsWith('_number') || c.key === 'course_code' ? 'mono' : ''}`}
                      >
                        {formatCell(c.key, row[c.key])}
                      </td>
                    ))}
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
