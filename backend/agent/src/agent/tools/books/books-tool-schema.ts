import { Effect, Schema } from "effect";

import type { KeepInTaxBooks } from "@/agent/core/ports/keepintax-ports";
import { appRuntime } from "@/server/runtime/app-runtime.server";

import { trimmedLengthString } from "../../../../backend/shared/schema/trimmed-length-string";

// The input pieces the books and reports tools share, and the one way they
// run: the request's KeepInTaxBooks read, as the data owner, changing
// nothing (queryExpenses keeps its own file, as it was).

/** One of the user's businesses, by number. */
export const businessNumberInput = Schema.optionalKey(
  Schema.String.check(Schema.isPattern(/^\d{5,12}$/u)).annotate({
    description:
      "One of the user's businesses, its number from <businesses> in the user context: the one the user named or chose. Left out: the business this conversation is about, else their only one, else BUSINESS_REQUIRED",
  })
);

/** Multi-business scope belongs only to independent reads, never action preparation. */
export const readBusinessInputs = {
  businessNumber: businessNumberInput,
  businessNumbers: Schema.optionalKey(
    Schema.Array(Schema.String.check(Schema.isPattern(/^\d{5,12}$/u)))
      .check(Schema.isMinLength(2), Schema.isMaxLength(20))
      .annotate({
        description: "Selected business numbers. Reads run in parallel.",
      })
  ),
  allBusinesses: Schema.optionalKey(
    Schema.Boolean.annotate({
      description:
        "True only when the user chose all businesses, including both of two.",
    })
  ),
};

class BusinessScopeError extends Error {
  override readonly name = "BusinessScopeError";
  readonly _tag = "BusinessScopeError";
}

interface ReadScope {
  readonly businessNumber?: string;
  readonly businessNumbers?: readonly string[];
  readonly allBusinesses?: boolean;
}

/**
 * Resolve the entire selection before reading, then run the existing authorized
 * port per business. A failure (including revoked access) fails the whole batch.
 *
 * @param books - Request-bound directory.
 * @param read - Single-business read.
 * @param query - Filters and optional explicit scope.
 * @returns A single result or the ordered results without a synthetic total.
 */
export const scopedBooksRead = <Q extends ReadScope, Answer>(
  books: Pick<KeepInTaxBooks, "listBusinesses">,
  read: (
    input: Omit<Q, "businessNumbers" | "allBusinesses"> & {
      readonly businessNumber?: string;
    }
  ) => Effect.Effect<Answer, Error>,
  query: Q
) =>
  Effect.gen(function* resolveScope() {
    const { businessNumbers, allBusinesses, ...filters } = query;

    if (businessNumbers === undefined && allBusinesses !== true) {
      return yield* read(filters);
    }

    if (
      query.businessNumber !== undefined ||
      (businessNumbers !== undefined && allBusinesses === true)
    ) {
      return yield* Effect.fail(
        new BusinessScopeError(
          "EXPENSE_SCOPE_INVALID: select exactly one business scope"
        )
      );
    }

    const { businesses } = yield* books.listBusinesses();
    const owned = new Set(businesses.map(({ number }) => number));
    const selected = [...new Set(businessNumbers ?? owned)];

    if (
      selected.length === 0 ||
      selected.some((number) => !owned.has(number))
    ) {
      return yield* Effect.fail(
        new BusinessScopeError(
          "BUSINESS_NOT_FOUND: selection outside this directory"
        )
      );
    }

    const results = yield* Effect.all(
      selected.map((businessNumber) =>
        Effect.suspend(() => read({ ...filters, businessNumber }))
      ),
      { concurrency: 4 }
    );

    return { businesses: results };
  });

const isoDate = Schema.String.check(
  Schema.isPattern(/^\d{4}-(?:0[1-9]|1[0-2])-(?:0[1-9]|[12]\d|3[01])$/u)
);

/** The range's first day. */
export const fromInput = isoDate.annotate({
  description:
    'The range\'s first day, YYYY-MM-DD. "This year" starts on January 1 of the current year',
});

/** The range's last day. */
export const toInput = isoDate.annotate({
  description: "The range's last day, YYYY-MM-DD, inclusive",
});

/**
 * Free text the model fills from the user's words (trimmed-length-string.ts:
 * the JSON Schema the model reads describes the input side).
 *
 * @param description - What the text is.
 * @returns The schema.
 */
export const textInput = (description: string) =>
  Schema.optionalKey(
    trimmedLengthString(1, 100).pipe(Schema.annotateEncoded({ description }))
  );

/**
 * Whether to return the rows themselves.
 *
 * @param description - What the rows are.
 * @returns The schema.
 */
export const includeRowsInput = (description: string) =>
  Schema.optionalKey(Schema.Boolean.annotate({ description }));

/**
 * Runs one books read on the app's runtime, stopped with the tool call.
 *
 * @param read - The read.
 * @param signal - The tool call's abort signal.
 * @returns The read's answer.
 */
export const runBooksRead = async <Answer>(
  read: Effect.Effect<Answer, Error>,
  signal: AbortSignal | undefined
) => await appRuntime.runPromise(read, { signal });
