import { recordDebt } from '@/server/debts/index.server';
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return recordDebt(request, (await params).id);
}
