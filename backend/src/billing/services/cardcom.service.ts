import { assertCardcomNetworkAllowed, isDevCompletionOnly } from '../domain/dev-completion-mode';
import { assertCardcomQaCustomer } from '../domain/cardcom-qa-sandbox';
import { HttpService } from '@nestjs/axios';
import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { firstValueFrom } from 'rxjs';
import { sanitizeCardcomDescription } from '../utils/cardcom-description';

/** LowProfile operations we use. ChargeAndCreateToken = paid checkout;
 * CreateTokenOnly = replace saved card without charging. */
export type CardcomLowProfileOperation = 'ChargeAndCreateToken' | 'CreateTokenOnly';

export interface CardcomLowProfileInput {
  firebaseId?: string;
  billingAttemptId?: number | null;
  subscriptionId: number;
  amountAgorot: number;
  planName: string;
  /**
   * Pre-built ReturnValue JSON, echoed back in the webhook + redirect. The
   * caller owns the intent contract (CHECKOUT vs CHANGE_PM) so CardcomService
   * stays agnostic of routing. Max 250 chars (CardCom limit).
   */
  returnValue: string;
  /** Defaults to ChargeAndCreateToken (paid checkout). */
  operation?: CardcomLowProfileOperation;
  /**
   * Token-creation validation type, placed under AdvancedDefinition:
   *   2 = J2 (card validation only, NO charge / NO hold) — used by CreateTokenOnly.
   *   5 = J5 (authorization hold for the passed amount).
   * Omit for a normal charge.
   */
  jValidateType?: number;
  customerName?: string | null;
  customerEmail?: string | null;
  customerPhone?: string | null;
  customerIdentityNumber?: string | null;
  businessNumber?: string | null;
}

export interface CardcomLowProfileResult {
  lowProfileId: string;
  paymentUrl: string;
  rawResponse: Record<string, any>;
}

export interface CardcomChargeByTokenInput {
  firebaseId?: string;
  billingAttemptId?: number;
  /** Decrypted CardCom token GUID. Never logged. */
  token: string;
  /** Card expiry as MMYY, e.g. month=12 year=2026 → "1226". */
  cardExpirationMMYY: string;
  /** Charge amount in agorot — converted to NIS internally, same convention as createLowProfileCheckout. */
  amountAgorot: number;
  /** Idempotency key sent to CardCom as ExternalUniqTranId, e.g. "renewal:123:2026-07". */
  externalUniqTranId: string;
  subscriptionId?: number | null;
  payer?: {
    fullName: string | null;
    identityNumber: string | null;
    email: string | null;
    phone: string | null;
    businessNumber: string | null;
  } | null;
}

/**
 * Response shape for POST /api/v11/Transactions/Transaction (schema: TransactionInfo).
 * Field names verified against the spec supplied for the renewal feature — not the
 * full CardCom OpenAPI doc, since that isn't available in this environment.
 */
export interface CardcomTransactionInfo {
  ResponseCode: number;
  Description?: string;
  TranzactionId?: number;
  Amount?: number;
  ApprovalNumber?: string;
  Last4CardDigits?: number;
  Last4CardDigitsString?: string;
  CardMonth?: number;
  CardYear?: number;
  [key: string]: any;
}

/**
 * One row of the POST /api/v11/Transactions/GetTransactionInfoById response
 * (schema: ExtShvaParams — the endpoint returns an ARRAY of these).
 * Only the fields we consume are typed. Verified against the official CardCom
 * OpenAPI spec v11 and the documented LowProfile token-creation example.
 */
export interface CardcomExtShvaParams {
  /** Last 4 card digits, e.g. "0000" (the card's real last 4 — not a placeholder). */
  CardNumber5?: string | number;
  /** Card brand code: 0=PrivateCard 1=Mastercard 2=Visa 3=Maestro 5=Isracard (documented table). */
  Mutag24?: string | number;
  /** Card expiry as MMYY, e.g. "1024" = 10/2024. */
  Tokef30?: string;
  /** Human-readable card name, e.g. "ויזה רגיל". */
  CardName?: string;
  CardToken?: string;
  InternalDealNumber?: number;
  [key: string]: any;
}

export class CardcomApiError extends Error {
  constructor(
    message: string,
    public readonly responseCode?: number,
    public readonly cardcomDescription?: string,
    public readonly rawResponse?: Record<string, any>,
  ) {
    super(message);
    this.name = 'CardcomApiError';
  }
}

/**
 * Thin wrapper around the CardCom LowProfile API (v11).
 * All CardCom-specific knowledge lives here — BillingService never touches
 * raw CardCom payloads or field names.
 *
 * Field names are verified against the official CardCom OpenAPI spec v11.
 * CreateLowProfile has additionalProperties:false, so any unknown field
 * causes a 400 from CardCom.
 *
 * ApiPassword is intentionally NOT included in LowProfile/Create requests —
 * it is not part of the CreateLowProfile schema and would cause a 400.
 * It is stored separately for future use by Refund and Document endpoints.
 */
@Injectable()
export class CardcomService implements OnModuleInit {
  private readonly logger = new Logger(CardcomService.name);

  private static readonly DEFAULT_CREATE_URL =
    'https://secure.cardcom.solutions/api/v11/LowProfile/Create';
  private static readonly DEFAULT_TRANSACTION_URL =
    'https://secure.cardcom.solutions/api/v11/Transactions/Transaction';
  private static readonly DEFAULT_TRANSACTION_INFO_URL =
    'https://secure.cardcom.solutions/api/v11/Transactions/GetTransactionInfoById';

  private static readonly DEFAULT_TRANSACTION_BY_EXTERNAL_ID_URL =
    'https://secure.cardcom.solutions/api/v11/Transactions/GetTransactionByExternalUniqTran';

  private terminalNumber!: string;
  private apiName!: string;
  /** Used by GetTransactionInfoById (UserPassword) — never sent to LowProfile/Create. */
  private apiPassword!: string;
  private createUrl!: string;
  private successUrl!: string;
  private failedUrl!: string;
  private webhookUrl!: string;
  private transactionUrl!: string;
  private transactionInfoUrl!: string;

  constructor(private readonly http: HttpService) {}

  /**
   * Validates all required CardCom env vars at startup.
   * The app will not start if any are missing.
   */
  onModuleInit(): void {
    if (isDevCompletionOnly()) return;
    const required: Record<string, string | undefined> = {
      CARDCOM_TERMINAL_NUMBER: process.env.CARDCOM_TERMINAL_NUMBER,
      CARDCOM_API_NAME: process.env.CARDCOM_API_NAME,
      CARDCOM_API_PASSWORD: process.env.CARDCOM_API_PASSWORD,
      CARDCOM_SUCCESS_URL: process.env.CARDCOM_SUCCESS_URL,
      CARDCOM_FAILED_URL: process.env.CARDCOM_FAILED_URL,
      CARDCOM_WEBHOOK_BASE_URL: process.env.CARDCOM_WEBHOOK_BASE_URL,
    };

    const missing = Object.entries(required)
      .filter(([, v]) => !v)
      .map(([k]) => k);

    if (missing.length > 0) {
      throw new Error(
        `CardcomService: missing required environment variables: ${missing.join(', ')}`,
      );
    }

    this.terminalNumber = required.CARDCOM_TERMINAL_NUMBER!;
    this.apiName = required.CARDCOM_API_NAME!;
    this.apiPassword = required.CARDCOM_API_PASSWORD!;
    this.successUrl = required.CARDCOM_SUCCESS_URL!;
    this.failedUrl = required.CARDCOM_FAILED_URL!;
    // Each environment (local dev + ngrok, production) sets its own
    // CARDCOM_WEBHOOK_BASE_URL. The webhook path is fixed and built here so
    // dev/prod can never end up pointing at each other's callback URL.
    this.webhookUrl = `${required.CARDCOM_WEBHOOK_BASE_URL!.replace(/\/+$/, '')}/billing/cardcom/webhook`;
    this.createUrl = CardcomService.DEFAULT_CREATE_URL;
    this.transactionUrl = CardcomService.DEFAULT_TRANSACTION_URL;
    this.transactionInfoUrl = CardcomService.DEFAULT_TRANSACTION_INFO_URL;

    this.logger.log(
      `CardCom configured: terminal=***${this.terminalNumber.slice(-4)} ` +
        `apiName=${this.apiName} url=${this.createUrl}`,
    );
  }

  async createLowProfileCheckout(
    input: CardcomLowProfileInput,
  ): Promise<CardcomLowProfileResult> {
    assertCardcomNetworkAllowed();
    assertCardcomQaCustomer(input.customerEmail);
    // CardCom expects amount in NIS (decimal shekels). We store in integer agorot.
    const amountNis = input.amountAgorot / 100;

    // Fix 3: TerminalNumber is typed as integer in the CreateLowProfile schema.
    const terminalNumberInt = parseInt(this.terminalNumber, 10);

    const operation: CardcomLowProfileOperation = input.operation ?? 'ChargeAndCreateToken';

    const payload: Record<string, any> = {
      // ── Required fields ────────────────────────────────────────────────────
      TerminalNumber: terminalNumberInt,
      ApiName: this.apiName,
      // ApiPassword is NOT part of CreateLowProfile (additionalProperties:false).
      // Sending it would cause a 400. It is used only by Refund/Document endpoints.
      Amount: amountNis,
      // Fix 6: FailedRedirectUrl is the documented required field name.
      SuccessRedirectUrl: this.successUrl,
      FailedRedirectUrl: this.failedUrl,
      WebHookUrl: this.webhookUrl,

      // ── Optional top-level fields ──────────────────────────────────────────
      ProductName: input.planName,
      // ReturnValue is echoed back in webhook + redirect URLs. The caller builds
      // it with an explicit intent (CHECKOUT / CHANGE_PM) so the webhook can route.
      ReturnValue: input.returnValue,
      // Fix 4: ISOCoinId is the documented field name (not CoinID). 1 = ILS.
      ISOCoinId: 1,
      // Fix 5: Operation enum replaces non-existent TokenizationMode.
      //   ChargeAndCreateToken → charges the card and returns a token (checkout).
      //   CreateTokenOnly      → saves a token WITHOUT charging (change-payment-method).
      Operation: operation,
    };

    // JValidateType lives inside AdvancedDefinition (verified against the v11
    // Swagger: AdvancedLPDefinition.JValidateType; CreateLowProfile is
    // additionalProperties:false — placing it top-level would 400).
    // IMPORTANT: the Swagger default is 5 (J5 = authorization HOLD for Amount).
    // For change-payment-method we send 2 (J2 = simple card validation) so the
    // card is validated WITHOUT any charge or hold. Must be sent explicitly —
    // omitting it would fall back to J5 and place a hold.
    if (input.jValidateType != null) {
      payload['AdvancedDefinition'] = { JValidateType: input.jValidateType };
    }
    

    // Fix 7: Customer fields are not top-level. They go inside UIDefinition.
    const uiDefinition: Record<string, any> = {
      IsHideCardOwnerName: false,
      IsHideCardOwnerPhone: false,
      IsCardOwnerPhoneRequired: true,
      IsHideCardOwnerEmail: false,
      IsCardOwnerEmailRequired: true,
      IsHideCardOwnerIdentityNumber: false,
    };
    if (input.customerEmail) uiDefinition['CardOwnerEmailValue'] = input.customerEmail;
    if (input.customerName) uiDefinition['CardOwnerNameValue'] = input.customerName;
    if (input.customerPhone) uiDefinition['CardOwnerPhoneValue'] = input.customerPhone;
    if (input.customerIdentityNumber) uiDefinition['CardOwnerIdValue'] = input.customerIdentityNumber;
    uiDefinition['CustomFields'] = [
      ...(input.businessNumber
        ? [{ Id: 1, Value: input.businessNumber.slice(0, 50) }]
        : []),
      { Id: 2, Value: String(input.subscriptionId).slice(0, 50) },
    ];
    payload['UIDefinition'] = uiDefinition;

    // Creating a hosted page does not mean the customer has paid.
    this.logger.log(JSON.stringify({
      event: 'BILLING_PROVIDER_HTTP_DISPATCH',
      message: operation === 'CreateTokenOnly' ? 'נשלחה בקשה לעדכון כרטיס בקארדקום' : 'נשלחה בקשה ליצירת עמוד תשלום בקארדקום',
      operation: operation === 'CreateTokenOnly' ? 'TOKEN_CREATE_ONLY' : 'HOSTED_CHECKOUT_CREATE',
      firebaseId: input.firebaseId ?? null, attemptId: input.billingAttemptId ?? null,
      subscriptionId: input.subscriptionId, amountAgorot: input.amountAgorot, currency: 'ILS',
    }));

    let rawResponse: Record<string, any>;

    try {
      const response = await firstValueFrom(
        this.http.post<Record<string, any>>(this.createUrl, payload, {
          headers: { 'Content-Type': 'application/json' },
          timeout: 30_000,
        }),
      );
      rawResponse = response.data ?? {};
    } catch (err: any) {
      const detail: string = err?.response?.data
        ? JSON.stringify(err.response.data).slice(0, 500)
        : (err?.message ?? 'HTTP request failed');
      this.logger.error(
        `CardCom HTTP error for subscriptionId=${input.subscriptionId}: ${detail}`,
      );
      const body = err?.response?.data;
      throw new CardcomApiError(`CardCom HTTP request failed: ${detail}`,
        typeof body?.ResponseCode === 'number' ? body.ResponseCode : undefined,
        typeof body?.Description === 'string' ? body.Description : undefined);
    }

    // Response field names verified against CreateLowProfileResponse schema (PascalCase only).
    const responseCode: number = rawResponse['ResponseCode'] ?? -1;
    const description: string = rawResponse['Description'] ?? '';
    const lowProfileId: string = rawResponse['LowProfileId'] ?? '';
    const paymentUrl: string = rawResponse['Url'] ?? '';

    if (responseCode !== 0) {
      this.logger.error(
        `CardCom rejected subscriptionId=${input.subscriptionId}: code=${responseCode} desc=${description}`,
      );
      throw new CardcomApiError(
        `CardCom error (code ${responseCode}): ${description || 'Unknown error'}`,
        responseCode,
        description,
        rawResponse,
      );
    }

    if (!lowProfileId) {
      throw new CardcomApiError(
        'CardCom returned success but LowProfileId is missing',
        responseCode,
        description,
        rawResponse,
      );
    }

    if (!paymentUrl) {
      throw new CardcomApiError(
        'CardCom returned success but payment URL (Url) is missing',
        responseCode,
        description,
        rawResponse,
      );
    }

    this.logger.log(
      `CardCom LowProfile created: subscriptionId=${input.subscriptionId} lowProfileId=${lowProfileId}`,
    );

    return { lowProfileId, paymentUrl, rawResponse };
  }

  private lookupErrorResponse(err: any): CardcomTransactionInfo | null {
    const data = err?.response?.data;
    const status = err?.response?.status;
    // Read endpoints can return valid business results inside HTTP errors.
    // Code zero inside an HTTP error never certifies a successful payment.
    if (status >= 400 && status < 600 && data && typeof data === 'object' &&
        Number.isSafeInteger(data.ResponseCode) && data.ResponseCode !== 0 &&
        typeof data.Description === 'string') {
      return { ResponseCode: data.ResponseCode, LookupHttpStatus: status,
        Description: sanitizeCardcomDescription(data.Description, [this.apiName, this.apiPassword]) ?? '' };
    }
    return null;
  }

  /**
   * Calls CardCom LowProfile/GetLpResult to independently verify a payment.
   * Used by the webhook handler to confirm the charge before activating the subscription.
   *
   * Request schema (GetLowProfileResult): TerminalNumber, ApiName, LowProfileId.
   * No ApiPassword required (verified against Swagger v11).
   * Response schema: LowProfileResult — same shape as the webhook payload.
   */
  async getLowProfileResult(lowProfileId: string): Promise<Record<string, any>> {
    assertCardcomNetworkAllowed();
    const resultUrl = 'https://secure.cardcom.solutions/api/v11/LowProfile/GetLpResult';

    const payload = {
      TerminalNumber: parseInt(this.terminalNumber, 10),
      ApiName: this.apiName,
      LowProfileId: lowProfileId,
    };

    this.logger.log(`CardCom GetLpResult → lowProfileId=${lowProfileId}`);

    try {
      const response = await firstValueFrom(
        this.http.post<Record<string, any>>(resultUrl, payload, {
          headers: { 'Content-Type': 'application/json' },
          timeout: 30_000,
        }),
      );
      return response.data ?? {};
    } catch (err: any) {
      const structured = this.lookupErrorResponse(err);
      if (structured) return structured;

      const detail: string = err?.response?.data
        ? JSON.stringify(err.response.data).slice(0, 500)
        : (err?.message ?? 'HTTP request failed');
      this.logger.error(`CardCom GetLpResult HTTP error for ${lowProfileId}: ${detail}`);
      throw new CardcomApiError(`CardCom GetLpResult failed: ${detail}`);
    }
  }

  /**
   * Calls CardCom Transactions/Transaction to charge a stored token directly —
   * the monthly renewal flow (no LowProfile/hosted-page involved).
   *
   * Request schema (TransactionReq), per the spec supplied for this feature:
   *   TerminalNumber, ApiName, Amount, Token, CardExpirationMMYY, ISOCoinId,
   *   ExternalUniqTranId, ExternalUniqUniqTranIdResponse.
   * No ApiPassword and no CVV — neither is part of this request shape.
   *
   * Does NOT throw on a CardCom-level decline (ResponseCode !== 0) — the raw
   * response is returned so the caller can log/branch on the failure details.
   * Only throws CardcomApiError on a transport-level failure (no response at all).
   *
   * Never logs params.token.
   */
  async chargeByToken(input: CardcomChargeByTokenInput): Promise<CardcomTransactionInfo> {
    assertCardcomNetworkAllowed();
    assertCardcomQaCustomer(input.payer?.email);
    const amountNis = input.amountAgorot / 100;
    const terminalNumberInt = parseInt(this.terminalNumber, 10);

    const payload: Record<string, any> = {
      TerminalNumber: terminalNumberInt,
      ApiName: this.apiName,
      Amount: amountNis,
      Token: input.token,
      CardExpirationMMYY: input.cardExpirationMMYY,
      ISOCoinId: 1,
      ExternalUniqTranId: input.externalUniqTranId,
      ExternalUniqUniqTranIdResponse: true,
    };
    if (input.payer) {
      payload.CardOwnerInformation = {
        ...(input.payer.phone ? { Phone: input.payer.phone } : {}),
        ...(input.payer.fullName ? { FullName: input.payer.fullName } : {}),
        ...(input.payer.identityNumber
          ? { IdentityNumber: input.payer.identityNumber }
          : {}),
        ...(input.payer.email ? { CardOwnerEmail: input.payer.email } : {}),
      };
      payload.CustomFields = [
        { Id: 1, Value: (input.payer.businessNumber ?? '').slice(0, 50) },
        { Id: 2, Value: String(input.subscriptionId ?? '').slice(0, 50) },
      ];
    }

    this.logger.log(JSON.stringify({
      event: 'BILLING_PROVIDER_HTTP_DISPATCH', operation: 'TOKEN_CHARGE',
      message: 'נשלחה בקשת חיוב לקארדקום',
      firebaseId: input.firebaseId ?? null, attemptId: input.billingAttemptId ?? null,
      externalUniqTranId: input.externalUniqTranId,
      subscriptionId: input.subscriptionId ?? null,
      amountAgorot: input.amountAgorot, currency: 'ILS',
    }));

    let rawResponse: Record<string, any>;

    try {
      const response = await firstValueFrom(
        this.http.post<Record<string, any>>(this.transactionUrl, payload, {
          headers: { 'Content-Type': 'application/json' },
          timeout: 30_000,
        }),
      );
      rawResponse = response.data ?? {};
    } catch (err: any) {
      const responseCode = Number.isInteger(err?.response?.data?.ResponseCode)
        ? err.response.data.ResponseCode : null;
      const description = sanitizeCardcomDescription(err?.response?.data?.Description);
      this.logger.error(JSON.stringify({
        event: 'BILLING_PROVIDER_HTTP_ERROR', operation: 'TOKEN_CHARGE',
        firebaseId: input.firebaseId ?? null, attemptId: input.billingAttemptId ?? null,
        externalUniqTranId: input.externalUniqTranId,
        responseCode, description: description ?? null,
      }));
      throw new CardcomApiError('CardCom Transaction HTTP request failed',
        responseCode ?? undefined, description ?? undefined);
    }

    const responseCode: number = rawResponse['ResponseCode'] ?? -1;
    this.logger.log(JSON.stringify({
      event: 'BILLING_PROVIDER_HTTP_RESPONSE', operation: 'TOKEN_CHARGE',
      firebaseId: input.firebaseId ?? null, attemptId: input.billingAttemptId ?? null,
      subscriptionId: input.subscriptionId ?? null,
      externalUniqTranId: input.externalUniqTranId, responseCode,
      hasTransactionId: rawResponse['TranzactionId'] != null,
    }));

    return rawResponse as CardcomTransactionInfo;
  }

  /**
   * Read-only reconciliation lookup: POST Transactions/GetTransactionByExternalUniqTran
   * ("validate if there is a successful transaction using the External UniqTranId",
   * CardCom OpenAPI v11). Request schema (GetExternalUniqTranIdStatusReq):
   * TerminalNumber, ApiName, ExternalUniqTranId. Response schema: TransactionInfo
   * (ResponseCode 0 = a successful transaction exists).
   *
   * Never charges, refunds, voids or creates anything. The response is returned
   * raw: what any non-zero ResponseCode means (not found, declined, ...) is NOT
   * documented, so callers must never read it as proof that nothing was charged.
   * Structured nonzero HTTP error responses retain their code and sanitized description.
   * Transport failures, malformed responses and code zero on HTTP errors still throw.
   */
  async getTransactionByExternalUniqTran(
    externalUniqTranId: string,
  ): Promise<CardcomTransactionInfo> {
    assertCardcomNetworkAllowed();
    const payload = {
      TerminalNumber: parseInt(this.terminalNumber, 10),
      ApiName: this.apiName,
      ExternalUniqTranId: externalUniqTranId,
    };

    this.logger.log(
      `CardCom GetTransactionByExternalUniqTran → externalUniqTranId=${externalUniqTranId}`,
    );

    try {
      const response = await firstValueFrom(
        this.http.post<Record<string, any>>(
          CardcomService.DEFAULT_TRANSACTION_BY_EXTERNAL_ID_URL,
          payload,
          {
            headers: { 'Content-Type': 'application/json' },
            timeout: 30_000,
          },
        ),
      );
      return { ...(response.data ?? {}), ResponseCode: response.data?.ResponseCode, LookupHttpStatus: response.status };
    } catch (err: any) {
      const structured = this.lookupErrorResponse(err);
      if (structured) return structured;
      const detail: string = err?.response?.data
        ? JSON.stringify(err.response.data).slice(0, 500)
        : (err?.message ?? 'HTTP request failed');
      this.logger.error(
        `CardCom GetTransactionByExternalUniqTran HTTP error for externalUniqTranId=${externalUniqTranId}: ${detail}`,
      );
      throw new CardcomApiError(
        `CardCom GetTransactionByExternalUniqTran failed: ${detail}`,
      );
    }
  }

  /**
   * Calls CardCom Transactions/GetTransactionInfoById to fetch the raw SHVA
   * parameters of a transaction. Used to complete card details (last4 / brand /
   * expiry) after a CreateTokenOnly (J2) validation when the LowProfile result
   * carries no TranzactionInfo — the v11 spec only guarantees TranzactionInfo
   * for ChargeOnly / ChargeAndCreateToken.
   *
   * Request schema (TransactionInfoRequest): TerminalNumber, UserName,
   * UserPassword, InternalDealNumber — this endpoint DOES require ApiPassword
   * (as UserPassword), unlike LowProfile/Create. Response: array of ExtShvaParams.
   *
   * Never logs credentials.
   */
  async getTransactionInfoById(tranzactionId: number): Promise<CardcomExtShvaParams[]> {
    assertCardcomNetworkAllowed();
    const payload = {
      TerminalNumber: parseInt(this.terminalNumber, 10),
      UserName: this.apiName,
      UserPassword: this.apiPassword,
      InternalDealNumber: tranzactionId,
    };

    this.logger.log(`CardCom GetTransactionInfoById → tranzactionId=${tranzactionId}`);

    try {
      const response = await firstValueFrom(
        this.http.post<CardcomExtShvaParams[] | CardcomExtShvaParams>(
          this.transactionInfoUrl,
          payload,
          {
            headers: { 'Content-Type': 'application/json' },
            timeout: 30_000,
          },
        ),
      );
      const data = response.data;
      return Array.isArray(data) ? data : data != null ? [data] : [];
    } catch (err: any) {
      const detail: string = err?.response?.data
        ? JSON.stringify(err.response.data).slice(0, 500)
        : (err?.message ?? 'HTTP request failed');
      this.logger.error(
        `CardCom GetTransactionInfoById HTTP error for tranzactionId=${tranzactionId}: ${detail}`,
      );
      throw new CardcomApiError(`CardCom GetTransactionInfoById failed: ${detail}`);
    }
  }

  /**
   * Exposes credentials for future CardCom endpoints that require ApiPassword
   * (Refund, Documents). Never call from the checkout flow.
   */
  getApiCredentials(): { apiName: string; apiPassword: string; terminalNumber: number } {
    return {
      apiName: this.apiName,
      apiPassword: this.apiPassword,
      terminalNumber: parseInt(this.terminalNumber, 10),
    };
  }

  /** Official v11 RefundByTransactionIdReq. No transport retries: its external
   * refund id has no documented exactly-once guarantee. Only call after a durable reservation. */
  async refundTransaction(input: { transactionId: string; amountAgorot: number; requestId: string }): Promise<{
    ResponseCode: number; NewTranzactionId?: number; Description?: string | null;
  }> {
    assertCardcomNetworkAllowed();
    const id = Number(input.transactionId);
    if (!Number.isSafeInteger(id) || id <= 0 || !Number.isSafeInteger(input.amountAgorot) || input.amountAgorot <= 0) {
      throw new Error('Invalid refund parameters');
    }
    try {
      const { data } = await firstValueFrom(this.http.post(
        'https://secure.cardcom.solutions/api/v11/Transactions/RefundByTransactionId', {
          ApiName: this.apiName, ApiPassword: this.apiPassword,
          TransactionId: id, PartialSum: input.amountAgorot / 100,
          CancelOnly: false, AllowMultipleRefunds: true,
          ExternalRefundDealId: input.requestId,
        }, { timeout: 30_000, maxRedirects: 0 }));
      return { ResponseCode: data?.ResponseCode, NewTranzactionId: data?.NewTranzactionId,
        Description: sanitizeCardcomDescription(data?.Description, [this.apiName, this.apiPassword]) };
    } catch (error) {
      const body = error?.response?.data;
      if (body && typeof body === 'object') return {
        ResponseCode: Number.isInteger(body.ResponseCode) && body.ResponseCode !== 0 ? body.ResponseCode : undefined,
        Description: sanitizeCardcomDescription(body.Description, [this.apiName, this.apiPassword]),
      };
      // Never propagate axios config/credentials or assume a transport failure means no refund.
      throw new CardcomApiError('Refund result is unknown');
    }
  }

  /** Read-only official ListTransactions. Return a whitelist; tokens/card data never escape. */
  async listRefundEvidence(from: Date, to: Date) {
    assertCardcomNetworkAllowed();
    const date = (d: Date) => `${String(d.getUTCDate()).padStart(2, '0')}${String(d.getUTCMonth() + 1).padStart(2, '0')}${d.getUTCFullYear()}`;
    const transactions: Array<{ transactionId: number; uid: string; amount: number; responseCode: number;
      description: string | null; isRefund: boolean; coinId: number; terminal: number; date: string }> = [];
    for (let page = 1; page <= 10; page++) {
      let data;
      try { ({ data } = await firstValueFrom(this.http.post(
        'https://secure.cardcom.solutions/api/v11/Transactions/ListTransactions', {
          ApiName: this.apiName, ApiPassword: this.apiPassword, FromDate: date(from), ToDate: date(to),
          TranStatus: 'All', Page: page, Page_size: 2000, LimitForTerminal: parseInt(this.terminalNumber, 10),
        }, { timeout: 30_000, maxRedirects: 0 }))); }
      catch { throw new CardcomApiError('Read-only CardCom refund lookup failed'); }
      if (data?.ResponseCode !== 0 || !Array.isArray(data.Tranzactions)) throw new CardcomApiError('Read-only CardCom refund lookup not confirmed');
      for (const row of data.Tranzactions) transactions.push({ transactionId: row.TranzactionId, uid: row.Uid,
        amount: row.Amount, responseCode: row.ResponseCode, isRefund: row.IsRefund,
        coinId: row.CoinId, terminal: row.TerminalNumber, date: row.CreateDate,
        description: sanitizeCardcomDescription(row.Description, [this.apiName, this.apiPassword]) });
      if (data.Tranzactions.length < 2000) return { transactions, complete: true };
    }
    return { transactions, complete: false };
  }
}
