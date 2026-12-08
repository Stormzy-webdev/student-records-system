import { NavLink, Navigate, Route, Routes } from 'react-router-dom';
import { api } from './api.js';
import { TermsContext, useAsync } from './hooks.js';
import { ErrorMessage, Loading } from './components/ui.jsx';
import StudentSearch from './pages/StudentSearch.jsx';
import StudentRecord from './pages/StudentRecord.jsx';
import Enrollment from './pages/Enrollment.jsx';
import BatchJobs from './pages/BatchJobs.jsx';
import Report from './pages/Report.jsx';

const REPORT_LINKS = [
  ['class-list', 'Class lists'],
  ['at-risk', 'At-risk students'],
  ['pass-rates', 'Course pass rates'],
  ['capacity', 'Enrollment vs capacity'],
];

export default function App() {
  const terms = useAsync(() => api.terms(), []);

  return (
    <div className="shell">
      <header className="topbar">
        <div className="brand">
          <img src="/favicon.svg" alt="" width="24" height="24" />
          <span>Student Records</span>
        </div>
        <div className="topbar-meta">
          {terms.data && (
            <span title="All rules are evaluated against this date">
              Business date <strong>{terms.data.businessDate}</strong>
            </span>
          )}
          <span>
            Signed in as <strong>registrar.web</strong>
          </span>
        </div>
      </header>

      <nav className="sidebar" aria-label="Main">
        <div className="sidebar-inner">
          <div className="nav-group">Student records</div>
          <NavLink to="/students">Student search</NavLink>
          <NavLink to="/enroll">Enroll / drop</NavLink>
          <div className="nav-group">Processing</div>
          <NavLink to="/batch">End-of-term batch</NavLink>
          <div className="nav-group">Reports</div>
          {REPORT_LINKS.map(([id, label]) => (
            <NavLink key={id} to={`/reports/${id}`}>
              {label}
            </NavLink>
          ))}
        </div>
      </nav>

      <main className="content">
        {terms.loading && <Loading />}
        <ErrorMessage error={terms.error} />
        {terms.data && (
          <TermsContext.Provider value={terms.data}>
            <Routes>
              <Route path="/" element={<Navigate to="/students" replace />} />
              <Route path="/students" element={<StudentSearch />} />
              <Route path="/students/:id" element={<StudentRecord />} />
              <Route path="/enroll" element={<Enrollment />} />
              <Route path="/batch" element={<BatchJobs />} />
              <Route path="/reports/:reportId" element={<Report />} />
              <Route path="*" element={<p>Page not found.</p>} />
            </Routes>
          </TermsContext.Provider>
        )}
      </main>
    </div>
  );
}
