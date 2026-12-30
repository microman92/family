import { getBills, saveBill } from '@/server/recurring/index.server';
export const GET = getBills;
export async function POST(request: Request) {
  return saveBill(request);
}
