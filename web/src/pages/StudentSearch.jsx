import { useNavigate } from 'react-router-dom';
import { Card, PageHeader } from '../components/ui.jsx';
import StudentPicker from '../components/StudentPicker.jsx';

export default function StudentSearch() {
  const navigate = useNavigate();
  return (
    <>
      <PageHeader title="Student search" subtitle="Find a student by student number or name to open their record." />
      <Card>
        <StudentPicker onSelect={(s) => navigate(`/students/${s.student_id}`)} />
      </Card>
    </>
  );
}
