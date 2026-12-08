import { Router } from 'express';
import { query } from '../db.js';
import { REPORTS } from '../reports/definitions.js';
import { toCsv } from '../reports/csv.js';
import { NotFoundError } from '../lib/errors.js';
import { parseId, parseTermCode } from '../lib/http.js';

export const reportsRouter = Router();

// GET /api/reports  the report catalogue
reportsRouter.get('/', (_req, res) => {
  res.json({
    reports: Object.entries(REPORTS).map(([id, r]) => ({
      id,
      title: r.title,
      description: r.description,
      termRequired: r.termRequired,
      sectionFilter: Boolean(r.sectionFilter),
      columns: r.columns.map(([key, label]) => ({ key, label })),
    })),
  });
});

// GET /api/reports/:id?term=2026S2[&section=12][&format=csv]
reportsRouter.get('/:id', async (req, res) => {
  const report = Object.hasOwn(REPORTS, req.params.id) ? REPORTS[req.params.id] : undefined;
  if (!report) throw new NotFoundError(`Unknown report "${req.params.id}".`);

  const term = parseTermCode(req.query.term, { required: report.termRequired });
  const section = report.sectionFilter && req.query.section ? parseId(req.query.section, 'section') : undefined;

  const where = [];
  const params = [];
  if (term) {
    params.push(term);
    where.push(`term_code = $${params.length}`);
  }
  if (section) {
    params.push(section);
    where.push(`section_id = $${params.length}`);
  }

  const { rows } = await query(
    `SELECT ${report.columns.map(([key]) => key).join(', ')}
     FROM ${report.view}
     ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
     ORDER BY ${report.orderBy}
     LIMIT 5000`,
    params,
  );

  if (req.query.format === 'csv') {
    const name = [req.params.id, term, section && `section-${section}`].filter(Boolean).join('_');
    res.set('Content-Type', 'text/csv; charset=utf-8');
    res.set('Content-Disposition', `attachment; filename="${name}.csv"`);
    // BOM so Excel opens UTF-8 names (e.g. accented characters) correctly.
    return res.send(`﻿${toCsv(report.columns, rows)}`);
  }
  res.json({ title: report.title, columns: report.columns.map(([key, label]) => ({ key, label })), rows });
});
