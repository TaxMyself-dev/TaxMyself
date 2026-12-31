import { invalidResponseDiagnostic, reviewOf } from './invalid-response-diagnostic';

describe('retained document evidence', () => {
  const job:any={id:'job',claim_id:1,provider:'openai',purpose:'DOCUMENT',state:'BLOCKED',
    error_code:'INVALID_AI_RESPONSE',result_json:{invoices:null,technicalCode:'DOCUMENT_ANALYSIS_CURRENCY_UNRESOLVED',
      rawResponse:JSON.stringify({invoices:[{supplier:'Example',date:'2026-01-02',currency:null,
        amount:12,recipient_email:'private',recipient_address:'secret'}]})}};
  it('offers limited review without treating partial results as accepted',()=>{
    const review=reviewOf(job);
    expect(review).toMatchObject({category:'partial',freshAnalysis:true,missing:['currency']});
    expect(review.reviewFields).toEqual({supplier:'Example',date:'2026-01-02',amount:12});
    expect(JSON.stringify(invalidResponseDiagnostic(job,job.result_json))).not.toMatch(/private|secret|Example/);
  });
  it('does not combine multiple invoices or trust a free-form error',()=>{
    const result_json={invoices:null,technicalCode:'private',rawResponse:'{"invoices":[{},{}]}'};
    expect(reviewOf({...job,result_json})).toMatchObject({reviewFields:undefined,analysisReason:'UNSPECIFIED',freshAnalysis:false});
  });
});
