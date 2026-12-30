import 'server-only';
import { AccessDeniedError, requireCurrentFamilyCapability } from '@/server/access/index.server';
import { readFilters } from './filters';
import { journal, financeAuthors } from './queries';
import { journalCsv } from './csv';

const headers = { 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' };
export async function exportJournal(request: Request) {
  const params = new URL(request.url).searchParams;
  const scope = params.get('scope');
  const filters = readFilters(Object.fromEntries(params));
  if (!filters.success || (scope !== 'family' && scope !== 'private')) {
    return new Response('Проверьте параметры отчёта.', { status: 400, headers });
  }
  try {
    const { client, user, familyId } = await requireCurrentFamilyCapability('finance.read');
    const [report, authors] = await Promise.all([
      journal(client, scope, scope === 'family' ? familyId : user.id, 1, 10000, filters.data),
      financeAuthors(client, scope, user.id),
    ]);
    if (!report) return new Response('Не удалось получить журнал.', { status: 503, headers });
    if (report.more)
      return new Response('В выборке больше 10 000 операций. Выберите меньший период.', {
        status: 413,
        headers,
      });
    return new Response(journalCsv(report.entries, authors), {
      headers: {
        ...headers,
        'Content-Type': 'text/csv; charset=utf-8',
        'Content-Disposition': 'attachment; filename="family-' + scope + '.csv"',
      },
    });
  } catch (error) {
    if (error instanceof AccessDeniedError) return new Response(null, { status: 403, headers });
    throw error;
  }
}
