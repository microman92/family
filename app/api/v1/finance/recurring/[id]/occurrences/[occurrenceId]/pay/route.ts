import { saveBill } from '@/server/recurring/index.server';
export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string; occurrenceId: string }> },
) {
  const { id, occurrenceId } = await params;
  return saveBill(request, { bill: id, occurrence: occurrenceId });
}
