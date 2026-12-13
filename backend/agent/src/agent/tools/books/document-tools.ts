import { tool } from "ai";
import { Schema } from "effect";

import { toStandardSchema } from "../../../../backend/shared/schema/standard-schema";
import { agentToolContextSchema } from "../../core/tool-runtime/agent-tool-context";
import { agentToolCallKey } from "../../core/tool-runtime/agent-tool-idempotency";
import { runBooksRead } from "./books-tool-schema";

const text = Schema.optionalKey(Schema.String);
const number = Schema.optionalKey(Schema.Finite);
const docType = Schema.Literals([
  "RECEIPT",
  "TAX_INVOICE",
  "TAX_INVOICE_RECEIPT",
  "TRANSACTION_INVOICE",
  "CREDIT_INVOICE",
  "PRICE_QUOTE",
  "WORK_ORDER",
]);

const draftFields = {
  businessNumber: Schema.String,
  docType,
  clientRowId: Schema.optionalKey(Schema.Int),
  docData: Schema.Struct({
    docDate: text,
    currency: text,
    docDescription: text,
    docSubtitle: text,
    docVatRate: number,
    recipientName: text,
    recipientId: text,
    recipientPhone: text,
    recipientEmail: text,
    recipientAddress: text,
    sendEmailToRecipient: Schema.optionalKey(
      Schema.Boolean.annotate({
        description:
          "New drafts default to true for email delivery after manual issuance unless the user opts out. Use the saved customer email; ask for an address only if delivery is enabled and none is known. Preserve this value on edits unless asked to change it.",
      })
    ),
    withholdingTaxAmount: number,
    parentDocType: text,
    parentDocNumber: text,
    transferDetails: Schema.optionalKey(
      Schema.Struct({
        bank: text,
        branch: text,
        accountNumber: text,
        beneficiary: text,
      })
    ),
  }),
  linesData: Schema.Array(
    Schema.Struct({
      description: text,
      unitType: text,
      unitQuantity: number,
      sum: number,
      discount: number,
      vatOpts: Schema.optionalKey(
        Schema.Literals(["INCLUDE", "EXCLUDE", "WITHOUT"])
      ),
    })
  ).check(Schema.isMaxLength(500)),
  paymentData: Schema.Array(
    Schema.Struct({
      paymentMethod: Schema.optionalKey(
        Schema.String.annotate({
          description:
            "Payment category: CASH, BANK_TRANSFER, CREDIT_CARD, CHECK or APP. Bit/ביט is APP with appName=Bit; PayBox is APP with appName=PayBox; PepperPay is APP with appName=PepperPay. App names are not payment categories. String compatibility is retained for historical stored calls.",
        })
      ),
      paymentSum: number,
      paymentDate: text,
      bankNumber: text,
      bankName: text,
      branchNumber: text,
      accountNumber: text,
      checkNumber: text,
      cardCompany: text,
      card4Number: text,
      creditTransType: text,
      creditPayNumber: number,
      appName: Schema.optionalKey(
        Schema.String.annotate({
          description:
            "For paymentMethod=APP, the editor app name is Bit, PayBox, PepperPay or Other. Use Bit for ביט. This is separate from the APP payment category.",
        })
      ),
    })
  ).check(Schema.isMaxLength(500)),
};

const contactPatch = Schema.Struct({
  name: text,
  id: text,
  phone: text,
  email: text,
  address: text,
});

export const updateClientTool = tool({
  description:
    "Update a customer in one business after approval. Identify the customer with listClients in that business. Supply clientRowId, changed contact fields, and expected prior values (empty string for absent values). Preserve omitted fields. Clear an optional field only when requested. A one-document delivery address belongs on the draft. Resolve ambiguous matches with the user. On conflict, reread the customer and request renewed approval. Claim success after status=updated.",
  inputSchema: toStandardSchema(
    Schema.Struct({
      clientRowId: Schema.Int,
      businessNumber: Schema.String,
      changes: contactPatch,
      expected: contactPatch,
    })
  ),
  contextSchema: agentToolContextSchema,
  execute: async (input, { context, toolCallId, abortSignal }) => {
    const action = context.books.updateClient;
    if (!action)
      throw new Error("DOCUMENTS_UNAVAILABLE: customer update unavailable");
    return await runBooksRead(
      action({
        ...input,
        operationId: agentToolCallKey(context.conversationId, toolCallId),
      }),
      abortSignal
    );
  },
});

export const createClientTool = tool({
  description:
    "Save a customer in one business after approval. When a document recipient is not saved, offer to save supplied details in the issuing business. Name is required. Israeli ID/tax number, phone, email and address are optional and must come from the user. Offer optional details once when only a name is given, then honor name-only requests or declined offers. To check duplicates, search with listClients in the same business once the customer is identifiable. Claim success after the saved identity is returned.",
  inputSchema: toStandardSchema(
    Schema.Struct({
      name: Schema.String,
      businessNumber: Schema.String,
      id: text,
      phone: text,
      email: text,
      address: text,
    })
  ),
  contextSchema: agentToolContextSchema,
  execute: async (input, { context, toolCallId, abortSignal }) => {
    const action = context.books.createClient;

    if (!action) {
      throw new Error("DOCUMENTS_UNAVAILABLE: customer creation unavailable");
    }
    return await runBooksRead(
      action({
        ...input,
        operationId: agentToolCallKey(context.conversationId, toolCallId),
      }),
      abortSignal
    );
  },
});

export const prepareDocumentDraftTool = tool({
  description:
    "Validate and calculate a PARTIAL document draft without saving or issuing. Supports all seven types. Use a confirmed clientRowId from listClients for the issuing business; no match: offer to save the customer using createClient with supplied details, without making customer creation mandatory for the draft. Amount sum is per unit, discount per line, VAT choice INCLUDE/EXCLUDE/WITHOUT; do not calculate derived totals. Dates YYYY-MM-DD, currency is editor currency code. New draft defaults: docDate=today in Asia/Jerusalem using the current turn's server-supplied time, unitQuantity=1 per item when the user gave no different value. Apply these without asking; honor stated dates/quantities and preserve existing draft values on edits. These defaults do not imply a payment date or payment received. Other values require user-provided data or verified business defaults. Ask grouped questions about returned missing/errors. For new drafts set sendEmailToRecipient=true by default, without asking whether to send; honor an explicit opt-out and preserve existing delivery preference on edits. Reuse the saved customer email; ask for the email only when delivery is enabled and no usable address is known. Use already supplied addresses. Permanent customer contact updates use updateClient with approval; document-only delivery addresses remain on the draft. Email is only sent after user issuance in the editor. Receipt/payment details must be real, never infer payment received. No official numbering/allocation fields.",
  inputSchema: toStandardSchema(Schema.Struct(draftFields)),
  contextSchema: agentToolContextSchema,
  execute: async (input, { context, abortSignal }) => {
    const action = context.books.prepareDocumentDraft;

    if (!action) {
      throw new Error("DOCUMENTS_UNAVAILABLE: draft preparation unavailable");
    }
    return await runBooksRead(action(input), abortSignal);
  },
});

export const saveDocumentDraftTool = tool({
  description:
    "Save or update a mutable draft ONLY, never issue, allocate, render or send. Complete required details using prepareDocumentDraft first, applying its current-Israel-date, quantity-one and email-delivery defaults for new drafts only when the user has not specified otherwise. allowIncomplete=true ONLY if user explicitly asks to complete missing fields in the editor. For corrections first readDocumentDraft, then send full merged content plus exact draftId/version. Conflict: reread and ask; never silently overwrite or save a separate copy. Return saved draft card only on status=saved. After saved, direct user to editor for review and manual issuance.",
  inputSchema: toStandardSchema(
    Schema.Struct({
      ...draftFields,
      draftId: Schema.optionalKey(Schema.Int),
      version: Schema.optionalKey(Schema.Int),
      allowIncomplete: Schema.optionalKey(Schema.Boolean),
    })
  ),
  contextSchema: agentToolContextSchema,
  execute: async (input, { context, toolCallId, abortSignal }) => {
    const action = context.books.saveDocumentDraft;

    if (!action) {
      throw new Error("DOCUMENTS_UNAVAILABLE: draft saving unavailable");
    }
    return await runBooksRead(
      action({
        ...input,
        operationId: agentToolCallKey(context.conversationId, toolCallId),
      }),
      abortSignal
    );
  },
});

export const readDocumentDraftTool = tool({
  description:
    "Read an owned active draft and its current version before modifying it. Consumed or inaccessible drafts cannot be edited. Preserve all existing fields unless user requests a change.",
  inputSchema: toStandardSchema(
    Schema.Struct({ businessNumber: Schema.String, draftId: Schema.Int })
  ),
  contextSchema: agentToolContextSchema,
  execute: async (input, { context, abortSignal }) => {
    const action = context.books.readDocumentDraft;

    if (!action) {
      throw new Error("DOCUMENTS_UNAVAILABLE: draft reading unavailable");
    }
    return await runBooksRead(action(input), abortSignal);
  },
});
