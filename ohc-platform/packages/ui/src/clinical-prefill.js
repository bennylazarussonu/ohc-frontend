function randomBetween(min, max, step = 1) {
  const count = Math.floor((max - min) / step);
  return Number((min + Math.floor(Math.random() * (count + 1)) * step).toFixed(1));
}

export function randomVision() {
  return {
    far_left_wo: '6/6', far_right_wo: '6/6', near_left_wo: 'N6', near_right_wo: 'N6',
    far_left_w: '', far_right_w: '', near_left_w: '', near_right_w: '',
    color_perception: 'Normal', without_glasses_diagnosis: '', with_glasses_diagnosis: '',
  };
}

export function randomNormalVitals() {
  const height = randomBetween(165, 180);
  return {
    weight: Number((randomBetween(20, 24, 0.1) * (height / 100) ** 2).toFixed(1)),
    height,
    temperature: randomBetween(36.5, 37.3, 0.1),
    heart_rate: randomBetween(64, 88),
    blood_pressure: `${randomBetween(105, 120)}/${randomBetween(65, 80)}`,
    spo2: randomBetween(97, 100),
  };
}

export function randomNormalRenewalFindings(worker = {}, generalCondition = 'Conscious, alert and oriented. Comfortable at rest.') {
  const vitals = randomNormalVitals();
  const [systolic, diastolic] = vitals.blood_pressure.split('/').map(Number);
  return {
    general_condition: generalCondition,
    pulse: vitals.heart_rate, systolic, diastolic, spo2: vitals.spo2,
    height: vitals.height, weight: vitals.weight, blood: worker.blood || null,
    vertigo_test_passed: 'Passed', remarks: '',
  };
}
