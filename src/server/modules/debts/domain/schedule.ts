type Parts = { principal: string; interest: string; fee: string };
type Installment = Parts & { id: string; due: string; planned: string };
export function total(parts: Parts) {
  return BigInt(parts.principal) + BigInt(parts.interest) + BigInt(parts.fee);
}

export function summarizeDebt<T extends Installment>(
  balance: string,
  schedule: T[],
  today: string,
) {
  let principal = 0n,
    interest = 0n,
    fee = 0n;
  const lines = schedule.map((row) => {
    principal += BigInt(row.principal);
    interest += BigInt(row.interest);
    fee += BigInt(row.fee);
    const left = total(row);
    const paid = BigInt(row.planned) - left;
    return {
      ...row,
      left: left.toString(),
      paid: paid.toString(),
      overdue: left > 0n && row.due < today,
    };
  });
  if (principal !== BigInt(balance)) throw new Error('Schedule and ledger disagree');
  const next = lines.find((row) => row.left !== '0') ?? null;
  return {
    lines,
    next,
    remaining: { principal: balance, interest: interest.toString(), fee: fee.toString() },
    outstanding: (principal + interest + fee).toString(),
  };
}
