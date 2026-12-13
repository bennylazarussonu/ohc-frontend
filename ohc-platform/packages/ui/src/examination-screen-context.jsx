import { ClinicalSteps } from './clinical-workflow.jsx';
import './examination-screen.css';

export function ExaminationScreenContext({ record, station }) {
  if (!record) return null;
  const finished = ['Declared Fit', 'Declared Unfit'].includes(record.status);
  return <div className="preemp-screen-context"><p><strong>{record.candidate.name}</strong><span>Examination {record.number}</span></p><ClinicalSteps steps={['Registration', 'Vitals', 'Vision', 'Doctor review', 'Outcome']} current={finished ? 4 : station === 'vitals' ? 1 : station === 'vision' ? 2 : 3} /></div>;
}
