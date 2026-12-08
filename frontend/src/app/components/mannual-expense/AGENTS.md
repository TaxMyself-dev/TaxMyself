## Purpose

Primary manual expense create/edit dialog, including OCR-assisted values,
supplier defaults, equipment, VAT periods, files and foreign currency.

## Key entities/files

- `mannual-expense.component.ts` owns form hydration, validation, save/update,
  duplicate confirmation, attachment lifecycle and VAT-period selection.
- `mannual-expense.service.ts` calls expense endpoints.
- `expense-currency.util.ts` maps original currency/amount and ILS amount between
  API records and form payloads.

## Main flows

- Actual document VAT and optional taxable/exempt split are editable in source
  currency for licensed businesses. Hydrate from persisted ILS values with the
  expense's historical conversion, not a new FX lookup. OCR fills these fields
  only while untouched; amount/currency edits invalidate late OCR prefill of
  dependent amounts. Validate the split before uploading/saving.
Autofill uses the shared durable analysis queue. Changing the selected file or destroying the component cancels polling only. Ignore results for an obsolete file/business and preserve controls edited after submission, including dependent supplier/category choices. Temporary analysis must not create an expense or archive document.


- Edit hydration must preserve the original foreign currency and original
  amount. `sum`/ILS conversion and `originalSum` are not interchangeable.
- Currency/date/original-amount changes must recompute or fetch conversion
  consistently before save; journal/report updates must receive the final ILS
  amount.
- Equipment, VAT, tax, recognition and reporting-period changes cross into
  bookkeeping/report behavior; follow the redesign plan and relevant tests.
- Category and sub-category resources are business-scoped. Sub-category
  loading must depend on both the selected category and selected business so a
  multi-business user cannot retain an empty or stale response when switching
  businesses (including the forced fixed-asset category).
- Duplicate override is an explicit second save; cancelled/failed uploads must
  preserve cleanup and retry behavior.

## Related topics

- `backend/src/expenses/AGENTS.md`
- `backend/src/bookkeeping/AGENTS.md`
- `backend/src/shared/AGENTS.md`
