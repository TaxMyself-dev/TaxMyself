/** Server-owned routing for the email pipeline; unset preserves legacy production SQL. */
export type EmailWorkerScope = 'local' | 'test' | `id-${string}`;
export interface EmailScopeSql {
  sql: string;
  params: string[];
}
export function emailWorkerScope(
  env: NodeJS.ProcessEnv = process.env,
): EmailWorkerScope | null {
  const value = env.EMAIL_WORKER_SCOPE;
  const workerId = env.EMAIL_WORKER_ID;
  if (workerId) {
    // The staged diagnostics table has the narrower worker_scope column: VARCHAR(10).
    if (!/^[a-z0-9][a-z0-9-]{0,6}$/.test(workerId))
      throw new Error('EMAIL_WORKER_ID must be 1 to 7 lowercase letters, digits or hyphens and start with a letter or digit');
    if (env.NODE_ENV !== 'development' || env.COMPOSIO_ENVIRONMENT !== 'dev' ||
        env.DB_DATABASE !== 'keepintax-dev' || (value && value !== 'local'))
      throw new Error('EMAIL_WORKER_ID requires local keepintax-dev email routing');
    return `id-${workerId}`;
  }
  if (value === undefined || value === '') {
    return env.NODE_ENV === 'development' && env.COMPOSIO_ENVIRONMENT === 'dev' &&
      env.DB_DATABASE === 'keepintax-dev' ? 'local' : null;
  }
  if (value !== 'local' && value !== 'test')
    throw new Error('EMAIL_WORKER_SCOPE must be local or test');
  if (env.NODE_ENV === 'production' || env.COMPOSIO_ENVIRONMENT !== 'dev')
    throw new Error(
      'Email worker routing requires DEV; production must leave EMAIL_WORKER_SCOPE unset',
    );
  return value;
}
export function emailRunScope(
  scope: EmailWorkerScope | null,
  column = 'worker_scope',
): EmailScopeSql {
  return scope
    ? { sql: ` AND ${column}=?`, params: [scope] }
    : { sql: '', params: [] };
}
export function emailRunClaimScope(scope: EmailWorkerScope | null): EmailScopeSql {
  if (!scope && process.env.COMPOSIO_ENVIRONMENT === 'dev' && process.env.DB_DATABASE === 'keepintax-dev') {
    return { sql: ' AND worker_scope IS NULL', params: [] };
  }
  return emailRunScope(scope);
}

export function emailWorkScope(
  scope: EmailWorkerScope | null,
  alias = 'imported_documents',
): EmailScopeSql {
  return scope
    ? {
        sql: ` AND EXISTS (SELECT 1 FROM email_import_runs scope_run WHERE scope_run.id=${alias}.email_run_id AND scope_run.firebase_id=${alias}.firebase_id AND scope_run.worker_scope=?)`,
        params: [scope],
      }
    : { sql: '', params: [] };
}
// While registration is open only the session's exact mailbox runs may pull.
// Preparation and AI stay closed even for those runs until explicit launch.
export function sessionAdmission(owner: string, run: string, allowSetup = false) {
  return ` AND NOT EXISTS (SELECT 1 FROM onboarding_sessions s WHERE s.owner_uid=${owner}
    AND (s.state IN ('setup','running') OR (s.saving=1 AND s.saving_touched_at>DATE_SUB(UTC_TIMESTAMP(3),INTERVAL 30 MINUTE)))
    AND NOT (s.state IN (${allowSetup ? "'setup','running'" : "'running'"})
      AND COALESCE(JSON_CONTAINS(s.run_ids,JSON_QUOTE(${run})),0)=1))`;
}
/** Admission fence shared by scanner, file preparation and AI workers. */
export function emailWorkAdmission(alias = 'imported_documents', staging = false): string {
  return sessionAdmission(alias + ".firebase_id", alias + ".email_run_id", staging) + ` AND NOT EXISTS (SELECT 1 FROM email_import_runs lifecycle_run WHERE lifecycle_run.id=${alias}.email_run_id AND lifecycle_run.firebase_id=${alias}.firebase_id AND lifecycle_run.error_code IN ('WAIT_TIMEOUT','USER_STOPPED'))`;
}
export function emailJobAdmission(alias = 'document_processing_jobs'): string {
  const jobRun = `(SELECT scoped.email_run_id FROM imported_documents scoped WHERE scoped.id=CAST(JSON_UNQUOTE(JSON_EXTRACT(${alias}.context_json,'$.importId')) AS UNSIGNED) AND scoped.firebase_id=${alias}.owner AND scoped.business_number=${alias}.business)`;
  return ` AND (${alias}.purpose<>'GMAIL' OR (1=1${sessionAdmission(alias + '.owner', jobRun)})) AND (${alias}.purpose<>'GMAIL' OR NOT EXISTS (SELECT 1 FROM imported_documents lifecycle_doc JOIN email_import_runs lifecycle_run ON lifecycle_run.id=lifecycle_doc.email_run_id AND lifecycle_run.firebase_id=lifecycle_doc.firebase_id WHERE lifecycle_doc.id=CAST(JSON_UNQUOTE(JSON_EXTRACT(${alias}.context_json,'$.importId')) AS UNSIGNED) AND lifecycle_doc.firebase_id=${alias}.owner AND lifecycle_doc.business_number=${alias}.business AND lifecycle_run.error_code IN ('WAIT_TIMEOUT','USER_STOPPED')))`;
}
export function emailAnalysisScope(
  scope: EmailWorkerScope | null,
  alias = 'document_processing_jobs',
): EmailScopeSql {
  return scope
    ? {
        sql: ` AND (${alias}.purpose<>'GMAIL' OR EXISTS (SELECT 1 FROM imported_documents scope_doc JOIN email_import_runs scope_run ON scope_run.id=scope_doc.email_run_id AND scope_run.firebase_id=scope_doc.firebase_id WHERE scope_doc.id=CAST(JSON_UNQUOTE(JSON_EXTRACT(${alias}.context_json,'$.importId')) AS UNSIGNED) AND scope_doc.firebase_id=${alias}.owner AND scope_doc.business_number=${alias}.business AND scope_run.worker_scope=?))`,
        params: [scope],
      }
    : { sql: '', params: [] };
}
/** Admission only: expired leases and unknown outcomes still require recovery/reporting. */
export function emailAnalysisAdmission(scope:EmailWorkerScope|null,alias='document_processing_jobs'):EmailScopeSql {
  const scoped=emailAnalysisScope(scope,alias);
  return {sql:emailJobAdmission(alias)+scoped.sql,params:scoped.params};
}
export function emailProtectedRootScope(
  scope: EmailWorkerScope | null,
  alias = 'protected_documents',
): EmailScopeSql {
  return scope
    ? {
        sql: ` AND (${alias}.source<>'GMAIL' OR EXISTS (SELECT 1 FROM email_import_runs scope_run WHERE scope_run.id=COALESCE((SELECT scope_doc.email_run_id FROM imported_documents scope_doc WHERE scope_doc.id=${alias}.original_import_id AND scope_doc.firebase_id=${alias}.firebase_id AND scope_doc.business_number=${alias}.business_number),JSON_UNQUOTE(JSON_EXTRACT(${alias}.metadata_json,'$.emailRunId'))) AND scope_run.firebase_id=${alias}.firebase_id AND scope_run.worker_scope=?))`,
        params: [scope],
      }
    : { sql: '', params: [] };
}
export function emailProtectedOperationScope(
  scope: EmailWorkerScope | null,
): EmailScopeSql {
  if (!scope) return { sql: '', params: [] };
  const root = emailProtectedRootScope(scope, 'scope_root');
  return {
    sql: ` AND EXISTS (SELECT 1 FROM protected_documents scope_root WHERE scope_root.id=document_replacement_operations.protected_id AND scope_root.firebase_id=document_replacement_operations.firebase_id AND scope_root.business_number=document_replacement_operations.business_number${root.sql})`,
    params: root.params,
  };
}

/** The isolated OB mail schema has its own scan and processing capacity. */
export function emailWorkerLock(name: string): string {
  return process.env.LOCAL_EMAIL_JOBS === 'true' ? 'keepintax-dev-ob-mail:' + name : name;
}
