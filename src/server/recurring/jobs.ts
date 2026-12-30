import 'server-only';
import { createClient } from '@supabase/supabase-js';
import { z } from 'zod';
import { expandOccurrences } from '@/server/modules/recurring/domain/schedule';

const lease = z.object({
  id: z.uuid(),
  lease: z.uuid(),
  start: z.iso.date(),
  first: z.iso.date(),
  last: z.iso.date(),
  rule: z.string(),
});
export async function generateBills(bill: string | null = null) {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL,
    key = process.env.SUPABASE_SECRET_KEY;
  if (!url || !key) throw new Error('Scheduler configuration missing');
  const client = createClient(url, key, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  let inserted = 0,
    failed = 0;
  for (let batch = 0; batch < 25; batch++) {
    const { data, error } = await client.rpc('claim_bill_jobs', { only_bill: bill });
    if (error) throw new Error('Failed to claim jobs');
    const jobs = lease.array().parse(data);
    if (!jobs.length) break;
    const results = await Promise.allSettled(
      jobs.map(async (job) => {
        const days = expandOccurrences(job.start, job.rule, job.first, job.last);
        const result = await client.rpc('finish_bill_job', {
          template: job.id,
          token: job.lease,
          through_day: job.last,
          days,
        });
        if (result.error) throw new Error('Schedule write failed');
        return Number(result.data);
      }),
    );
    for (const result of results)
      if (result.status === 'fulfilled') inserted += result.value;
      else failed++;
  }
  return { inserted, failed };
}
