import { Router } from 'express';
import { enrollStudent, dropEnrollment } from '../services/enrollmentService.js';
import { parseId, operatorOf } from '../lib/http.js';

export const enrollmentsRouter = Router();

// POST /api/enrollments  { studentId, sectionId }
// 201 with the new enrollment, or 422 { errors: [{ rule, message }] }.
enrollmentsRouter.post('/', async (req, res) => {
  const studentId = parseId(req.body?.studentId, 'studentId');
  const sectionId = parseId(req.body?.sectionId, 'sectionId');
  const result = await enrollStudent({ studentId, sectionId, operator: operatorOf(req) });
  res.status(201).json(result);
});

// POST /api/enrollments/:id/drop
enrollmentsRouter.post('/:id/drop', async (req, res) => {
  const enrollmentId = parseId(req.params.id, 'enrollment id');
  const result = await dropEnrollment({ enrollmentId, operator: operatorOf(req) });
  res.json(result);
});
