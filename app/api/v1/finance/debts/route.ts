import { getDebts, recordDebt } from '@/server/debts/index.server';
export const GET = getDebts;
export async function POST(request: Request) {
  return recordDebt(request);
}
