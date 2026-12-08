// Search-as-you-type student lookup by student number or name.
import { useState } from 'react';
import { api } from '../api.js';
import { useAsync, useDebounced } from '../hooks.js';
import { Badge, Empty, ErrorMessage } from './ui.jsx';
import { pct } from '../format.js';

export default function StudentPicker({ onSelect, autoFocus = true, compact = false }) {
  const [q, setQ] = useState('');
  const query = useDebounced(q.trim(), 200);
  const results = useAsync(() => api.searchStudents(query), [query]);
  const students = results.data?.students ?? [];

  return (
    <div className="student-picker">
      <label className="field search-field" htmlFor="student-search">
        <span>Student number or name</span>
        <input
          id="student-search"
          type="search"
          placeholder="e.g. 2612 or Naidoo"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          autoFocus={autoFocus}
          autoComplete="off"
        />
      </label>
      <ErrorMessage error={results.error} />
      {!results.loading && students.length === 0 && <Empty>No students match “{query}”.</Empty>}
      {students.length > 0 && (
        <div className="table-wrap">
          <table className={`table clickable ${results.loading ? 'is-stale' : ''}`}>
            <thead>
              <tr>
                <th>Student no.</th>
                <th>Name</th>
                {!compact && <th>Programme</th>}
                {!compact && <th>Intake</th>}
                <th>Status</th>
                {!compact && <th>Latest standing</th>}
                {!compact && <th className="num">Cumulative avg</th>}
              </tr>
            </thead>
            <tbody>
              {students.map((s) => (
                <tr
                  key={s.student_id}
                  tabIndex={0}
                  onClick={() => onSelect(s)}
                  onKeyDown={(e) => e.key === 'Enter' && onSelect(s)}
                >
                  <td className="mono">{s.student_number}</td>
                  <td>
                    {s.last_name}, {s.first_name}
                  </td>
                  {!compact && <td>{s.programme}</td>}
                  {!compact && <td>{s.intake_year}</td>}
                  <td>
                    <Badge>{s.status}</Badge>
                  </td>
                  {!compact && (
                    <td>
                      {s.latest_standing ? (
                        <>
                          <Badge>{s.latest_standing}</Badge> <span className="muted small">{s.latest_term}</span>
                        </>
                      ) : (
                        <span className="muted">—</span>
                      )}
                    </td>
                  )}
                  {!compact && <td className="num">{pct(s.cumulative_average)}</td>}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {students.length === 25 && (
        <p className="muted small">Showing the first 25 matches. Refine the search to narrow it down.</p>
      )}
    </div>
  );
}
