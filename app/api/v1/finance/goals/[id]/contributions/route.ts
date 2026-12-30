import { saveGoal } from '@/server/goals/index.server';
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return saveGoal(request, { id: (await params).id, action: 'contribute' });
}
