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
    "Update an existing customer permanently across ALL businesses of the data owner, independently of documents. Identify the customer using listClients; resolve ambiguous matches with the user. Supply clientRowId, only the changed contact fields in changes, and their current values from listClients in expected (use empty string for absent values). Omitted fields are preserved; empty string clears an optional field only when requested. User-provided corrections or permanent contact details belong in the customer record; a one-document delivery address belongs only in the draft. Infer this distinction from context and clarify genuine ambiguity. Never invent details or silently replace conflicting data. The approval card displays the exact patch and prior values before saving. No business required. A conflict requires rereading the customer and renewed approval. Existing drafts and issued documents are not rewritten; use the returned saved details for subsequent draft work. Claim success only after status=updated.",
  inputSchema: toStandardSchema(
    Schema.Struct({
      clientRowId: Schema.Int,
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
    "Save a customer shared by ALL businesses of the data owner, independently of documents. The goal is a useful contact with minimal unnecessary questions. When a document recipient is not saved, offer customer creation with the details already supplied; saving is optional and requires approval. A name is required; Israeli ID/tax number, phone, email and address are optional and must come from the user. A bare creation request needs an identifying detail, not a customer-list read. Focused listClients lookup prevents duplicates once the customer is identifiable. When only a name was supplied, normally offer useful optional details once before presenting approval; an explicit request to save only the name or a previously declined offer needs no further question. Reuse supplied details and never invent or demand optional data. Do not duplicate or overwrite a customer. The existing approval card displays these exact collected details before saving. No business required; claim success only after the saved identity is returned.",
  inputSchema: toStandardSchema(
    Schema.Struct({
      name: Schema.String,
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
    "Validate and calculate a PARTIAL document draft without saving or issuing. Supports all seven types. Use a confirmed clientRowId from listClients across the owner's businesses; no match: offer to save the customer using createClient with supplied details, without making customer creation mandatory for the draft. Amount sum is per unit, discount per line, VAT choice INCLUDE/EXCLUDE/WITHOUT; do not calculate derived totals. Dates YYYY-MM-DD, currency is editor currency code. New draft defaults: docDate=today in Asia/Jerusalem using the current turn's server-supplied time, unitQuantity=1 per item when the user gave no different value. Apply these without asking; honor stated dates/quantities and preserve existing draft values on edits. These defaults do not imply a payment date or payment received. Other values require user-provided data or verified business defaults. Ask grouped questions about returned missing/errors. For new drafts set sendEmailToRecipient=true by default, without asking whether to send; honor an explicit opt-out and preserve existing delivery preference on edits. Reuse the saved customer email; ask for the email only when delivery is enabled and no usable address is known. Use already supplied addresses. Permanent customer contact updates use updateClient with approval; document-only delivery addresses remain on the draft. Email is only sent after user issuance in the editor. Receipt/payment details must be real, never infer payment received. No official numbering/allocation fields.",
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
