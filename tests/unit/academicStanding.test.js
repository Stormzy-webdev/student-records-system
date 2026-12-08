import { describe, it, expect } from 'vitest';
import { academicStanding } from '../../server/batch/endOfTerm.js';

describe('academicStanding', () => {
  it.each([
    [100, "Dean's List"],
    [75, "Dean's List"],
    [74.99, 'Good Standing'],
    [62, 'Good Standing'],
    [50, 'Good Standing'],
    [49.99, 'Academic Probation'],
    [0, 'Academic Probation'],
  ])('a term average of %s gives %s', (avg, standing) => {
    expect(academicStanding(avg)).toBe(standing);
  });
});
