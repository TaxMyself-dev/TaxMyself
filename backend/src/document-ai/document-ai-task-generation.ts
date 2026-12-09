import { analysisContext, AnalysisJob } from './document-ai.types';
/** State and durable counters fence old deliveries without task state becoming authoritative. */
export const taskGeneration = (job: AnalysisJob): string => {
  const epoch = analysisContext(job.context_json).taskEpoch;
  return `${job.state}:${Number(job.attempts || 0)}:${Number(
    job.completion_attempts || 0,
  )}${epoch ? ':' + epoch : ''}`;
};
export const taskEligible = (job: AnalysisJob): boolean =>
  (job.state === 'READY' && !job.attempt_id) ||
  (job.state === 'RESULT_SAVED' && Number(job.completion_attempts || 0) < 5);
