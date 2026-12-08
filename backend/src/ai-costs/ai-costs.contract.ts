// Shared structural contract; no runtime imports across the ESM/Nest boundary.
export interface AiCostCall {
  id: string;
  feature: string;
  service: string;
  operation: string;
  provider: string;
  model: string;
  parentId?: string;
  requestId?: string;
  status: 'pending' | 'completed' | 'failed' | 'unknown';
  units?: Record<string, number>;
  providerCostUsd?: string;
}
