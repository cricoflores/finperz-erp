/* global __ENV */
import http from 'k6/http';
import { check } from 'k6';

const base = __ENV.BASE_URL || 'http://localhost:8000';

export const options = {
  scenarios: {
    constante: {
      executor: 'constant-arrival-rate',
      rate: Number(__ENV.RATE || 200),
      timeUnit: '1s',
      duration: __ENV.DURATION || '30s',
      preAllocatedVUs: Number(__ENV.VUS || 50),
      maxVUs: Number(__ENV.MAX_VUS || 200),
    },
  },
};

export default function () {
  const res = http.get(`${base}/api/cuentas`);
  check(res, { 'status 200': (r) => r.status === 200 });
}
