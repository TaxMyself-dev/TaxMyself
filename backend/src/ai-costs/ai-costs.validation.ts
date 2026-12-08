import { BadRequestException } from '@nestjs/common';
export function label(value: unknown, max = 128): string {
  if (
    typeof value !== 'string' ||
    !value.length ||
    value.length > max ||
    !/^[a-zA-Z0-9_.:@/-]+$/.test(value)
  )
    throw new BadRequestException('Invalid cost identifier');
  return value;
}
export function day(value: unknown): string {
  if (
    typeof value !== 'string' ||
    !/^\d{4}-\d{2}-\d{2}$/.test(value) ||
    !Number.isFinite(Date.parse(value)) ||
    new Date(value).toISOString().slice(0, 10) !== value
  )
    throw new BadRequestException('Invalid date');
  return value;
}
export function decimal(value: unknown, positive = false): string {
  if (
    typeof value !== 'string' ||
    !/^\d{1,10}(\.\d{1,12})?$/.test(value) ||
    (positive && Number(value) <= 0)
  )
    throw new BadRequestException('Invalid decimal');
  return value;
}
export function period(query: Record<string, string>) {
  const from = day(query.from),
    to = day(query.to);
  if (to < from || Date.parse(to) - Date.parse(from) > 366 * 86400000)
    throw new BadRequestException('Period must be at most 367 days');
  return { from, to };
}
