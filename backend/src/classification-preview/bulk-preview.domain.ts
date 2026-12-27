import {
  PurposeInput,
  PreviewDecision,
  PreviewSource,
  PURPOSE_SCHEMA,
  PREVIEW_INSTRUCTIONS,
  MAP_PURPOSE_INSTRUCTIONS,
  CONNECTION_INSTRUCTIONS,
  structuredPurposeSchema,
  validatePurpose,
  previewHash,
} from './preview.domain';
import {
  categorySchema,
  categoryMatchesPurpose,
  CATEGORY_INSTRUCTIONS,
  PRIVATE_OVERRIDE_INSTRUCTIONS,
} from './category-preview.domain';
export interface BulkEntry {
  id: number;
  input: PurposeInput;
}
export const profileOf = (input: PurposeInput) =>
  input.sources.filter((s) => s.id.startsWith('profile:'));
export const MAX_BULK_ROWS = 18;
export const MAX_PREVIEW_INPUT_CHARS = 18_000;

// Each quote remains a literal excerpt of one original source. Include the row
// ID in non-profile references to keep them scoped to their transaction.
function citedSources(sources: PreviewSource[], scope: string) {
  return sources.map((source, index) => ({
    id: source.id,
    excerpts: (source.text.match(/[^\n]{1,600}/gu) ?? [])
      .filter(quote => quote.trim())
      .map((quote, excerpt) => ({ ref: `${scope}:${index}:${excerpt}`, quote })),
  }));
}

function resolveReferences(raw: unknown, entry: BulkEntry, grounded: boolean) {
  if (!raw || typeof raw !== 'object') return raw;
  const profiles = profileOf(entry.input);
  const row = entry.input.sources.filter(source => !source.id.startsWith('profile:'));
  const sources = [...citedSources(profiles, 'p'), ...citedSources(row, String(entry.id))];
  const resolve = (ref: unknown) => {
    for (const source of sources) {
      const excerpt = source.excerpts.find(item => item.ref === ref);
      if (excerpt) return { sourceId: source.id, quote: excerpt.quote };
    }
    throw Error('UNGROUNDED_PREVIEW_EVIDENCE');
  };
  if (grounded) {
    const decision = raw as { profileEvidence: unknown; purchaseEvidence: unknown };
    const profileEvidence = decision.profileEvidence === null ? null : resolve(decision.profileEvidence);
    const purchaseEvidence = decision.purchaseEvidence === null ? null : resolve(decision.purchaseEvidence);
    if ((profileEvidence && !profileEvidence.sourceId.startsWith('profile:') &&
        !(entry.input.businessDefault && profileEvidence.sourceId === 'account')) ||
        (purchaseEvidence && !['transaction', 'answer'].includes(purchaseEvidence.sourceId)))
      throw Error('UNGROUNDED_PREVIEW_EVIDENCE');
    return { ...raw, profileEvidence, purchaseEvidence };
  }
  const { evidence } = raw as { evidence: unknown };
  return Array.isArray(evidence) ? { ...raw, evidence: evidence.map(resolve) } : raw;
}

export function bulkInput(entries: readonly BulkEntry[], references = false) {
  const shared = entries[0].input;
  return {
    activityMap: shared.activityMap,
    profile: references ? citedSources(profileOf(shared), 'p') : profileOf(shared),
    ...(shared.catalog
      ? {
          catalog: shared.catalog.map((option) => ({
            subCategoryId: option.subCategoryId,
            label: option.categoryName + '/' + option.subCategoryName,
            isPrivate: option.isPrivate,
            ...(shared.allowPrivateOverride && !option.isPrivate &&
              option.reportScope === 'pnl' && categoryMatchesPurpose(option, 'private', true) && { usableForPrivate: true }),
            reportScope: option.reportScope,
            ...(shared.annualRouting && option.unspecifiedAnnualDeposit && { unspecifiedAnnualDeposit: true }),
            ...(shared.allowPrivateOverride && option.reportScope === 'pnl' &&
              option.mappingStatus === 'missing_mapping' && { missingMapping: true }),
          })),
        }
      : {}),
    transactions: entries.map(({ id, input }) => {
      const sources = input.sources.filter(source => !source.id.startsWith('profile:'));
      return {
        id, amount: input.amount, currency: input.currency,
        ...(input.businessDefault && { businessDefault: true }),
        ...(input.annualRouting && { businessCreditCard: input.annualRouting.businessCreditCard }),
        sources: references ? citedSources(sources, String(id)) : sources,
        ...(references && input.answerContext && { answerContext: input.answerContext }),
      };
    }),
  };
}

/** Keep complete inputs and isolate rows that exceed the budget even on their own. */
export function planBulkGroups<T extends BulkEntry>(entries: readonly T[], references = false) {
  const groups: { entries: T[]; oversized?: true }[] = [];
  const fits = (group: T[]) =>
    JSON.stringify(bulkInput(group, references)).length <= MAX_PREVIEW_INPUT_CHARS;
  let current: T[] = [];
  const flush = () => {
    if (current.length) groups.push({ entries: current });
    current = [];
  };
  for (const entry of entries) {
    const candidate = [...current, entry];
    if (candidate.length <= MAX_BULK_ROWS && fits(candidate)) {
      current = candidate;
      continue;
    }
    flush();
    if (fits([entry])) current = [entry];
    else groups.push({ entries: [entry], oversized: true });
  }
  flush();
  return groups;
}

export function assertBulkEntries(entries: BulkEntry[]) {
  if (
    !Array.isArray(entries) ||
    !entries.length ||
    entries.length > MAX_BULK_ROWS ||
    entries.some(
      (e) => !e || !Number.isSafeInteger(e.id) || e.id < 0 || !e.input,
    ) ||
    new Set(entries.map((e) => e.id)).size !== entries.length
  )
    throw Error('INVALID_BULK_INPUT');
  const common = (input: PurposeInput) =>
    previewHash({
      profile: profileOf(input),
      map: input.activityMap,
      catalog: input.catalog,
      allowPrivateOverride: input.allowPrivateOverride,
      annualRouting: !!input.annualRouting,
    });
  if (entries.some((e) => common(e.input) !== common(entries[0].input)))
    throw Error('BULK_CONTEXT_MISMATCH');
}
export function bulkSchema(input: PurposeInput, ids: number[], references = false) {
  const base = input.activityMap
    ? structuredPurposeSchema(input.activityMap)
    : PURPOSE_SCHEMA;
  const decision = input.catalog
    ? {
        ...base,
        required: [...base.required, 'classification'],
        properties: {
          ...base.properties,
          classification: categorySchema(input.catalog),
        },
      }
    : base;
  // Encode existing purpose/question invariants in the transport contract,
  // rather than accepting a question on a decided purpose and discarding it later.
  const variants = bulkPurposes(input).map(
    (purpose) => ({
      ...decision,
      properties: {
        ...decision.properties,
        ...(references && { evidence: { type: 'array', items: { type: 'string' }, maxItems: 8 } }),
        purpose: { type: 'string', enum: [purpose] },
        question:
          purpose === 'clarify'
            ? { type: 'string', minLength: 1 }
            : { type: 'null' },
        missingInformation: {
          type: 'array',
          items: { type: 'string' },
          ...(purpose === 'clarify'
            ? { minItems: 1, maxItems: 5 }
            : { maxItems: 0 }),
        },
      },
    }),
  );
  return bulkResultSchema(ids, { anyOf: variants });
}

function bulkResultSchema<T extends object>(ids: number[], decision: T) {
  return {
    type: 'object',
    additionalProperties: false,
    required: ['results'],
    properties: {
      results: {
        type: 'array',
        minItems: ids.length,
        maxItems: ids.length,
        items: {
          type: 'object',
          additionalProperties: false,
          required: ['id', 'decision'],
          properties: {
            id: { type: 'integer', enum: ids },
            decision,
          },
        },
      },
    },
  };
}
function bulkPurposes(input: PurposeInput) {
  return ['business', 'private', 'mixed', 'clarify', ...(input.annualRouting ? ['annual'] : [])];
}

export function compactBulkSchema(input: PurposeInput, ids: number[]) {
  if (!input.catalog) throw Error('COMPACT_CATALOG_REQUIRED');
  return bulkResultSchema(ids, {
    type: 'object',
    additionalProperties: false,
    required: ['purpose', 'subCategoryId', 'reason', 'evidence', 'question'],
    properties: {
      purpose: { type: 'string', enum: bulkPurposes(input) },
      subCategoryId: categorySchema(input.catalog).properties.subCategoryId,
      reason: PURPOSE_SCHEMA.properties.reason,
      evidence: PURPOSE_SCHEMA.properties.evidence,
      question: PURPOSE_SCHEMA.properties.question,
    },
  });
}

export function groundedBulkSchema(input: PurposeInput, ids: number[], references = false) {
  if (!input.catalog) throw Error('COMPACT_CATALOG_REQUIRED');
  const citation = (sources: string[]) => references ? { type: 'string' } : ({
    type: 'object', additionalProperties: false, required: ['sourceId', 'quote'],
    properties: { sourceId: { type: 'string', enum: sources }, quote: { type: 'string' } },
  });
  const profileIds = [...profileOf(input).map(s => s.id), 'account'];
  const profile = citation(profileIds);
  const purchase = citation(['transaction', 'answer']);
  const nil = { type: 'null' };
  const status = { type: 'string', enum: ['selected', 'clarify', 'unavailable'] };
  const variants = bulkPurposes(input)
    .filter(purpose => purpose !== 'business' || profileIds.length)
    .map(purpose => ({
      type: 'object', additionalProperties: false,
      required: ['purpose', 'status', 'subCategoryId', 'reason', 'profileEvidence', 'purchaseEvidence', 'question'],
      properties: {
        purpose: { type: 'string', enum: [purpose] },
        status: purpose === 'clarify' ? { type: 'string', enum: ['clarify'] } : status,
        subCategoryId: ['business', 'private', 'annual'].includes(purpose)
          ? categorySchema(input.catalog!.filter(option => categoryMatchesPurpose(option, purpose, input.allowPrivateOverride, !!input.annualRouting))).properties.subCategoryId
          : nil,
        reason: PURPOSE_SCHEMA.properties.reason,
        profileEvidence: purpose === 'business' ? profile : nil,
        purchaseEvidence: purpose === 'clarify' ? nil : purchase,
        question: purpose === 'clarify' ? { type: 'string' } : PURPOSE_SCHEMA.properties.question,
      },
    }));
  return bulkResultSchema(ids, { anyOf: variants });
}

function validateCompactDecision(raw: unknown, input: PurposeInput) {
  const value = raw as Pick<PreviewDecision, 'purpose' | 'reason' | 'evidence' | 'question'> & {
    subCategoryId: number | null;
  };
  if (
    !input.catalog || !value ||
    Object.keys(value).sort().join(',') !== 'evidence,purpose,question,reason,subCategoryId' ||
    (value.question !== null && (typeof value.question !== 'string' || !value.question.trim())) ||
    (value.subCategoryId !== null && value.question !== null)
  ) throw Error('INVALID_COMPACT_DECISION');
  const { purpose, reason, evidence, question, subCategoryId } = value;
  // The question carries the missing fact in this transport. Adapt only after
  // checking the exact flat contract, then reuse category and evidence checks.
  const missing = question === null ? [] : [question];
  return validatePurpose({
    purpose, reason, evidence,
    question: purpose === 'clarify' ? question : null,
    missingInformation: purpose === 'clarify' ? missing : [],
    classification: {
      status: subCategoryId !== null ? 'selected' : question !== null ? 'clarify' : 'unavailable',
      subCategoryId, reason,
      question, missingInformation: missing,
    },
  }, input, false);
}

function validateGroundedDecision(raw: unknown, input: PurposeInput) {
  const value = raw as Pick<PreviewDecision, 'purpose' | 'reason' | 'question'> & {
    status: 'selected' | 'clarify' | 'unavailable';
    subCategoryId: number | null;
    profileEvidence: PreviewDecision['evidence'][number] | null;
    purchaseEvidence: PreviewDecision['evidence'][number] | null;
  };
  if (!value || Object.keys(value).sort().join(',') !==
      'profileEvidence,purchaseEvidence,purpose,question,reason,status,subCategoryId')
    throw Error('INVALID_GROUNDED_DECISION');
  const { purpose, status, subCategoryId, reason, profileEvidence, purchaseEvidence, question } = value;
  if (
    (purpose === 'business'
      ? typeof profileEvidence?.sourceId !== 'string' || (!profileEvidence.sourceId.startsWith('profile:') &&
        !(input.businessDefault && profileEvidence.sourceId === 'account'))
      : profileEvidence !== null) ||
    (purpose === 'clarify' ? purchaseEvidence !== null : !['transaction', 'answer'].includes(purchaseEvidence?.sourceId ?? '')) ||
    status !== (subCategoryId !== null ? 'selected' : question !== null ? 'clarify' : 'unavailable') ||
    (purpose === 'clarify' && status !== 'clarify')
  ) throw Error('INVALID_GROUNDED_DECISION');
  return validateCompactDecision({
    purpose, subCategoryId, reason, question,
    evidence: [profileEvidence, purchaseEvidence].filter(evidence => evidence !== null),
  }, input);
}

export function validateMany(
  raw: unknown,
  entries: BulkEntry[],
  compact: boolean | 'grounded' = false,
  references = false,
): { id: number; decision?: PreviewDecision; error?: string }[] {
  const value = raw as { results: { id: number; decision: unknown }[] };
  if (
    !value ||
    Object.keys(value).join(',') !== 'results' ||
    !Array.isArray(value.results) ||
    value.results.length !== entries.length ||
    value.results.some(
      (r) => !r || Object.keys(r).sort().join(',') !== 'decision,id',
    ) ||
    new Set(value.results.map((r) => r.id)).size !== entries.length
  )
    throw Error('BULK_ROW_SET_INVALID');
  return value.results.map((row) => {
    const entry = entries.find((e) => e.id === row.id);
    if (!entry) throw Error('BULK_FOREIGN_ROW');
    try {
      const decision = references ? resolveReferences(row.decision, entry, compact === 'grounded') : row.decision;
      return {
        id: row.id,
        decision: compact === 'grounded'
          ? validateGroundedDecision(decision, entry.input)
          : compact
            ? validateCompactDecision(decision, entry.input)
            : validatePurpose(decision, entry.input),
      };
    } catch (error) {
      return {
        id: row.id,
        error: error instanceof Error ? error.message : 'INVALID_BULK_ROW',
      };
    }
  });
}
export function bulkInstructions(input: PurposeInput, compact: boolean | 'grounded' = false, references = false) {
  const purpose = compact
    ? PREVIEW_INSTRUCTIONS.replace(
        'a question and missingInformation describing the materially competing interpretations',
        'one question that resolves the materially competing interpretations',
      ).replace(
        'Return business/private without a question when one interpretation dominates.',
        'When the purpose is clear, ask only if information is needed to choose the category.',
      )
    : PREVIEW_INSTRUCTIONS;
  const categoryInstructions = input.allowPrivateOverride
    ? CATEGORY_INSTRUCTIONS.replace('For private choose a private option.',
        PRIVATE_OVERRIDE_INSTRUCTIONS + ' A catalog option marked usableForPrivate is a valid selection for a private transaction when it matches the transaction type.')
    : CATEGORY_INSTRUCTIONS;
  const category = compact
    ? categoryInstructions.replace(
        /status selected requires.*?Empty catalog means unavailable\./,
        'When selected, return the catalog subCategoryId and question:null. For a genuine ambiguity about purpose or category, return subCategoryId:null and one focused question identifying the missing fact. If no appropriate option exists without ambiguity, return null for both fields and explain the gap in reason. An empty catalog has no available category. Return one short reason for the decision.',
      )
    : categoryInstructions;
  return (
    (input.catalog
      ? purpose.replace(
          'not a determination of accounting category, legal deductibility or VAT',
          'a purpose and catalog-category proposal, not a determination of legal deductibility or VAT',
        )
      : purpose) +
    (input.activityMap
      ? '\n' + MAP_PURPOSE_INSTRUCTIONS + (compact ? '' : '\n' + CONNECTION_INSTRUCTIONS)
      : '') +
    (input.catalog ? '\n' + category : '') +
    '\nFor an outgoing BANK_ACCOUNT transaction whose merchant is the card issuer, treat it as a monthly card settlement by default and select purpose private and catalog subcategory חיוב אשראי חודשי even for an explicitly business account. This bank entry settles card activity already represented by the individual card transactions. Do not ask whether the underlying purchases were business or private. A card name or description indicating a debit/direct card or immediate payment overrides that default. Understand the meaning of variants such as לאומי דביט, כרטיס דיירקט and כרטיס בחיוב מיידי. Classify an identifiable individual purchase by its purpose and category, otherwise ask for clarification. Explicit loan or early repayment descriptions should be classified according to the described operation. CREDIT_CARD indicates card-feed activity.' +
    '\nWhen a transaction includes evidence sources with group: IDs, they describe other charges from the same merchant and payment account. Return one decision that fits the whole group. Ask for clarification if the evidence supports incompatible classifications.' +
    (compact === 'grounded'
      ? '\nUse explicit status selected, clarify, or unavailable. For business, cite one exact short quote from this business profile (or the account usage for businessDefault) in profileEvidence and one short exact quote from this transaction or answer in purchaseEvidence. For private or mixed, cite the transaction or answer in purchaseEvidence and set profileEvidence to null. An account purpose alone is not a purchase quote. When you cannot ground the purpose, use purpose:clarify, status:clarify, null evidence and subCategoryId, and ask one question about the missing fact. When the purpose is grounded but category is unclear, retain the grounded purpose and its evidence, use status:clarify, subCategoryId:null and ask the one category question. Transfers, deposits, and loan repayments require a focused question if their nature or use is unknown. For bank card settlements follow the monthly card rule above. A generic provident-fund deposit label does not establish pension or training-fund subtype. Do not infer the item from the merchant alone when the category needs more detail; for example a restaurant charge does not establish delivery. A reference number or payment method does not identify the purchase.'
      : '') +
    (references
      ? '\nReturn citations only as provided excerpt ref strings. Pick the relevant original excerpt from this row or the shared profile. In grounded responses, profileEvidence and purchaseEvidence each hold a ref or null. Prior dialogue in answerContext is context only; cite the saved answer from the answer source. Ask a focused question if available excerpts cannot support a classification.'
      : '') +
    (input.annualRouting
      ? '\nAnnual-report routing takes precedence over business/private purpose when the transaction evidence supports an annual catalog item. Return purpose:annual with the matching mapped annual subCategoryId and an exact transaction or answer quote. For grounded output set profileEvidence:null. Assess donations before asking what was purchased or treating a payment as an unidentified transfer. Separate evidence about the payment purpose from payment mechanics: card processor metadata such as REGULAR or ONGOING, a reference, presenting a card, installment fields, or a standing order says how the payment was processed and is neither evidence of a purchase nor evidence against a donation. A recipient name that reasonably indicates charitable giving, a charitable nonprofit, a religious study institution supported by donations, or community fundraising can establish a likely donation even if the rest of the transaction is only processor metadata. When donation is the most plausible purpose and the row provides no concrete competing purpose, select the mapped annual donation category, set question to null, and cite the exact recipient name or payment-purpose text from this transaction or answer. Do not ask solely because the text lacks the word donation, because the payment is one-off, or because a purchase, service or membership fee is theoretically possible. Use this same threshold independently for every row and every batch. The same supplied recipient and purpose evidence should lead to the same decision. Do not change the threshold based on neighboring rows, date, amount, frequency, processor metadata, how well you recognize a recipient, or whether a legal name is abbreviated. Treat a meaningful charitable, nonprofit, or religious support signal in the recipient name as positive evidence. Recognize recipients by their ordinary public role when the supplied name reasonably identifies them: charitable foundations, disability inclusion and social welfare nonprofits, religious study institutions, community congregations, and public-interest advocacy nonprofits commonly accept financial support. Recognize such nonprofit identity from a distinctive recipient name plus truncated program or mission words when they are enough to identify the recipient. Generic words for a mission, medical care, or services alone do not identify a nonprofit or show a donation. For such a recipient, a payment without a concrete description of goods, fees, membership, or services is reasonably a donation. The possibility that the organization also sells services is not enough to ask. Use the exact supplied recipient name as evidence and do not invent organization details. Treat a registered-nonprofit marker in the recipient name, including the Hebrew registered-association suffix ע״ר in any common quote style, as positive evidence about the recipient. If that marker is attached to a distinctive recipient name and the payment has no substantive description of a purchase, service, dues, or fee, a donation is the default reasonable inference. Do not turn a hypothetical service into competing evidence. A name recognizable as a memorial or fundraising initiative can support the same inference; a first name, a slogan, or a generic campaign-like label without a recognizable charitable context cannot establish the identity or purpose by itself. Ask only when the supplied recipient and description provide no reasonable donation signal, or provide positive evidence of a different purpose. A personal name, a payment app, or a generic reference to an organization alone is insufficient. A government body, religious authority, or merchant that commonly charges for services does not indicate a donation by name alone. Use the donation category only for donations, never as a fallback for pensions or other annual items when their own category is unavailable. An explicitly identified pension or training-fund contribution goes to its specific annual category, regardless of payment source. A generic provident-fund deposit establishes a deposit, but never proves pension or training-fund subtype. If businessCreditCard is true, select the annual category marked unspecifiedAnnualDeposit for this generic deposit unless the evidence strongly indicates it is outside annual reporting. Otherwise ask the focused subtype question. The card flag alone cannot turn an unidentified charge into a deposit. Annual routing is for review, never certify eligibility, invent a subtype, or claim a deduction or VAT.'
      : '') +
    '\nClassify each transaction independently using the shared profile, catalog and map. Sources belong ONLY to their own transaction; never borrow quotations, accounts, answers or details from a neighboring row. Return exactly one result per supplied id. Keep every reason/explanation concise. Preserve necessary clarification questions and exact evidence; do not remove a required question to save space. Different rows may have different purposes/categories. No automatic retries or writes.'
  );
}
