// Only stable application-owned labels may reach the platform's error log.
type Area =
  | 'render'
  | 'route'
  | 'action'
  | 'proxy'
  | 'cron.bills'
  | 'cron.reminders'
  | 'storage.cleanup'
  | 'finance.report';
export function reportFailure(area: Area) {
  const incident = crypto.randomUUID();
  console.error(JSON.stringify({ event: 'family.failure', area, incident }));
  return incident;
}
