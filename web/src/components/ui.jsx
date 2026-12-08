// Small shared UI building blocks.
import { useTerms } from '../hooks.js';

const BADGE_TONES = {
  Active: 'green',
  Enrolled: 'green',
  Success: 'green',
  Pass: 'green',
  "Dean's List": 'blue',
  'Good Standing': 'neutral',
  Open: 'neutral',
  'Nearly full': 'amber',
  Running: 'amber',
  'In progress': 'amber',
  'No mark': 'amber',
  Suspended: 'red',
  Withdrawn: 'neutral',
  Graduated: 'blue',
  Dropped: 'neutral',
  Fail: 'red',
  Error: 'red',
  Full: 'red',
  'Academic Probation': 'red',
};

export function Badge({ children }) {
  return <span className={`badge badge-${BADGE_TONES[children] ?? 'neutral'}`}>{children}</span>;
}

export function PageHeader({ title, subtitle, actions }) {
  return (
    <div className="page-header">
      <div>
        <h1>{title}</h1>
        {subtitle && <p className="muted">{subtitle}</p>}
      </div>
      {actions && <div className="page-actions">{actions}</div>}
    </div>
  );
}

export function Card({ title, actions, children, className = '' }) {
  return (
    <section className={`card ${className}`}>
      {(title || actions) && (
        <header className="card-header">
          {title && <h2>{title}</h2>}
          {actions && <div className="card-actions">{actions}</div>}
        </header>
      )}
      <div className="card-body">{children}</div>
    </section>
  );
}

export function Loading({ label = 'Loading…' }) {
  return (
    <div className="loading" role="status">
      {label}
    </div>
  );
}

export function ErrorMessage({ error }) {
  if (!error) return null;
  return (
    <div className="alert alert-error" role="alert">
      {error.message}
    </div>
  );
}

/** Rule violations from a 422 response, one line per broken rule. */
export function RuleErrors({ title, errors }) {
  return (
    <div className="alert alert-error rule-errors" role="alert">
      <strong>{title}</strong>
      <ul>
        {errors.map((e, i) => (
          <li key={i}>
            <code className="rule-id">{e.rule}</code> {e.message}
          </li>
        ))}
      </ul>
    </div>
  );
}

export function Empty({ children }) {
  return <div className="empty">{children}</div>;
}

/** Term dropdown. `filter` limits which terms appear; `allowAll` adds an "All terms" option. */
export function TermSelect({ value, onChange, filter = () => true, allowAll = false, id = 'term' }) {
  const { terms } = useTerms();
  return (
    <label className="field" htmlFor={id}>
      <span>Term</span>
      <select id={id} value={value ?? ''} onChange={(e) => onChange(e.target.value)}>
        {allowAll && <option value="">All terms</option>}
        {terms.filter(filter).map((t) => (
          <option key={t.term_code} value={t.term_code}>
            {t.term_code} · {t.description}
            {t.enrollment_open ? ' (open for enrollment)' : ''}
          </option>
        ))}
      </select>
    </label>
  );
}
