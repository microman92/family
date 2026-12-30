import { getGoals, saveGoal } from '@/server/goals/index.server';
export const GET = getGoals;
export async function POST(request: Request) {
  return saveGoal(request);
}
