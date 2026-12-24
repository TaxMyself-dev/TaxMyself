import { ADDITIONAL_SETUP_QUESTIONS, setupAdditionalValues, setupAdditionalFromFacts, setupAdditionalMissing } from './setup.domain';
import {
  emptySetup,
  setupReportingMissing,
  setupStory,
  SETUP_STORY_PREFIX,
  setupFacts,
  setupFromFields,
  setupMissing,
  setupValues,
  validateSetup,
} from './setup.domain';
describe('owner setup contract', () => {
  const complete = () => ({
    ...emptySetup(),
    activity: 'עיצוב וייצור רהיטים',
    workplace: 'both' as const,
    vehicle: 'yes' as const,
    vehicleUse: 'business' as const,
    materials: 'yes' as const,
    materialDetails: 'עץ וצבע',
    employees: 'no' as const,
  });
  it('round trips free answers without turning client sites into an office', () => {
    const answers = validateSetup({...complete(), workplace:'other', workplaceOther:'  מהבית ובאתרי לקוחות  ', vehicle:'other', vehicleOther:'רכב שכור לפי צורך', materials:'other', materialsOther:'הלקוח מספק את הציוד', employees:'other', employeesOther:'קבלני משנה בלבד'});
    expect(setupMissing(answers)).toEqual([]);
    const values = setupValues(answers);
    expect(values.workplace).toBe('אחר: מהבית ובאתרי לקוחות');
    expect(values.employees).toBe('אחר: קבלני משנה בלבד');
    const fields = Object.entries(values).map(([key,value])=>({key,value,state:'known'}));
    expect(setupFromFields(fields)).toEqual(answers);
    expect(setupFacts(answers, fields, [])).toEqual([]);
  });
  it('requires nonblank detail for each selected other answer', () => {
    for (const key of ['workplace','vehicle','vehicleUse','materials','employees'] as const) {
      const answers = validateSetup({...complete(), [key]:'other', [key+'Other']:'  '});
      expect(setupMissing(answers).map(x=>x.key)).toContain(key+'Other');
    }
  });
  it('preserves a custom vehicle use and ignores hidden drafts after changing choices', () => {
    const answers=validateSetup({...complete(),vehicleUse:'other',vehicleUseOther:'שליחויות בלבד ובסופי שבוע פרטי'});
    const fields=Object.entries(setupValues(answers)).map(([key,value])=>({key,value,state:'known'}));
    expect(setupFromFields(fields)).toEqual(answers);
    const changed=validateSetup({...answers,vehicle:'no',workplaceOther:'מידע ישן',employeesOther:'מידע ישן'});
    expect(changed.vehicleUseOther).toBe('');
    expect(changed.workplaceOther).toBe('');
    expect(changed.employeesOther).toBe('');
    expect(setupValues(changed).vehicle).toBe('אין רכב');
  });
  it('rejects invalid or oversized free answers while accepting older clients', () => {
    expect(()=>validateSetup({...complete(),workplaceOther:5})).toThrow();
    expect(()=>validateSetup({...complete(),employeesOther:'x'.repeat(1501)})).toThrow();
    const old={...complete()}; delete old.workplaceOther; delete old.vehicleOther; delete old.vehicleUseOther; delete old.materialsOther; delete old.employeesOther;
    expect(setupMissing(validateSetup(old))).toEqual([]);
  });
  it('stores optional narrative as an auditable business fact without another profile column',()=>{
    const facts=setupFacts({...emptySetup(),businessStory:'מתקין רשתות אצל לקוחות'},[],[]);
    expect(facts).toEqual([expect.objectContaining({field:null,scope:'business',value:'מתקין רשתות אצל לקוחות'})]);
    expect(setupMissing({...emptySetup(),businessStory:'טקסט'})).toHaveLength(5);
    expect(()=>validateSetup({...emptySetup(),businessStory:'x'.repeat(2001)})).toThrow();
  });
  it('reads, corrects and clears only the setup narrative without repeated empty facts',()=>{
    const old={id:'old',scope_kind:'business',field_key:null,status:'active',statement:SETUP_STORY_PREFIX+'ישן',value_text:'ישן'};
    expect(setupStory([old])).toBe('ישן');
    expect(setupFacts({...emptySetup(),businessStory:'חדש'},[],[old])[0]).toEqual(expect.objectContaining({replaces:'old',change:'correction',value:'חדש'}));
    const cleared=setupFacts(emptySetup(),[],[old])[0];
    const saved={...old,id:'clear',statement:cleared.statement,value_text:null};
    expect(setupStory([saved])).toBe('');expect(setupFacts(emptySetup(),[],[saved])).toEqual([]);
  });
  it('requires a valid reporting period only for non-exempt businesses',()=>{
    for(const type of ['LICENSED','LIMITED_COMPANY','AUTHORIZED_PARTNERSHIP']){expect(setupReportingMissing(type,null)).toHaveLength(1);expect(setupReportingMissing(type,'NOT_REQUIRED')).toHaveLength(1);expect(setupReportingMissing(type,'MONTHLY_REPORT')).toEqual([]);expect(setupReportingMissing(type,'DUAL_MONTH_REPORT')).toEqual([]);}
    expect(setupReportingMissing('EXEMPT',null)).toEqual([]);expect(setupReportingMissing('EXEMPT_PARTNERSHIP',null)).toEqual([]);
  });
  it('requires exactly the five initial questions', () =>
    expect(setupMissing(emptySetup())).toHaveLength(5));
  it('requires conditional vehicle use and material details', () =>
    expect(
      setupMissing({ ...complete(), vehicleUse: '', materialDetails: ' ' }).map(
        (f) => f.key,
      ),
    ).toEqual(['vehicleUse', 'materialDetails']));
  it('accepts explicit no answers without inventing positive facts', () => {
    const value = {
      ...complete(),
      vehicle: 'no' as const,
      vehicleUse: '' as const,
      materials: 'no' as const,
      materialDetails: '',
    };
    expect(setupMissing(value)).toEqual([]);
    expect(setupValues(value).vehicle).toBe('אין רכב');
  });
  it('round trips the complete and partial canonical projections', () => {
    for (const value of [
      complete(),
      { ...complete(), vehicleUse: '' as const, materialDetails: '' },
    ]) {
      const fields = Object.entries(setupValues(value)).map(([key, value]) => ({
        key,
        value,
        state: 'known',
      }));
      expect(setupFromFields(fields)).toEqual(value);
    }
  });
  it('never treats skipped or unknown answers as sufficient', () => {
    const fields = Object.entries(setupValues(complete())).map(
      ([key, value]) => ({
        key,
        value,
        state: key === 'activity' ? 'skipped' : 'known',
      }),
    );
    expect(setupMissing(setupFromFields(fields))).toEqual([
      { key: 'activity', label: 'פעילות העסק' },
    ]);
  });
  it('rejects unsupported choices and extra fields', () => {
    expect(() =>
      validateSetup({ ...complete(), workplace: 'guess' }),
    ).toThrow();
    expect(() =>
      validateSetup({ ...complete(), businessNumber: 'another-owner' }),
    ).toThrow();
    expect(() =>
      validateSetup(JSON.parse('{"constructor":"injected"}')),
    ).toThrow();
  });
  it('requires fresh user confirmation for unstructured legacy answers', () => {
    const fields = Object.entries(setupValues(complete())).map(
      ([key, value]) => ({
        key,
        value: key === 'vehicle' ? 'יש שימוש עסקי ברכב' : value,
        state: 'known',
      }),
    );
    expect(setupMissing(setupFromFields(fields)).map((f) => f.key)).toContain(
      'vehicle',
    );
  });
  it('creates exact-evidence mutations and targets the existing owned fact for correction', () => {
    const old = [{ key: 'activity', state: 'known', value: 'ישן' }];
    const facts = setupFacts(complete(), old, [
      {
        id: 'fact',
        scope_kind: 'business',
        field_key: 'activity',
        status: 'active',
      },
    ]);
    expect(facts.find((f) => f.field === 'activity')).toMatchObject({
      replaces: 'fact',
      change: 'correction',
      evidence: 'עיצוב וייצור רהיטים',
    });
  });
  it('does not create repeat facts for unchanged answers', () => {
    const fields = Object.entries(setupValues(complete())).map(
      ([key, value]) => ({ key, value, state: 'known' }),
    );
    expect(setupFacts(complete(), fields, [])).toEqual([]);
  });
  it('preserves legacy workplace facts when an equivalent prefilled answer is submitted', () => {
    const fields = [
      { key: 'workplace', value: 'בית וגם משרד', state: 'known' },
    ];
    const answers = setupFromFields(fields);
    expect(answers.workplace).toBe('both');
    expect(setupFacts(answers, fields, [])).toEqual([]);
  });
  it('does not erase an unprojectable legacy fact while saving unrelated answers', () => {
    const fields = [
      { key: 'vehicle', value: 'יש שימוש עסקי ברכב', state: 'known' },
    ];
    const answers = { ...setupFromFields(fields), activity: 'עיצוב' };
    const facts = setupFacts(answers, fields, [
      {
        id: 'vehicle-fact',
        scope_kind: 'business',
        field_key: 'vehicle',
        status: 'active',
      },
    ]);
    expect(facts.map((f) => f.field)).toEqual(['activity']);
  });
  it('clearing a previous answer records uncertainty rather than retaining readiness', () => {
    const facts = setupFacts(
      emptySetup(),
      [{ key: 'activity', value: 'ישן', state: 'known' }],
      [
        {
          id: 'fact',
          field_key: 'activity',
          scope_kind: 'business',
          status: 'active',
        },
      ],
    );
    expect(facts).toHaveLength(1);
    expect(facts[0]).toMatchObject({
      field: 'activity',
      state: 'unknown',
      value: null,
      replaces: 'fact',
    });
  });
});

describe('additional onboarding questions without schema columns',()=>{
 const answers=()=>validateSetup({...emptySetup(),paidPremises:'yes',businessTravelAbroad:'no',subcontractors:'yes',imports:'no',deductedExpenses:'other',deductedExpensesOther:'עמלת זירת מכירה'});
 it('requires all five questions and a nonblank other detail',()=>{expect(setupAdditionalMissing(emptySetup())).toHaveLength(5);expect(setupAdditionalMissing(answers())).toEqual([]);expect(setupAdditionalMissing({...answers(),deductedExpensesOther:''})).toEqual([expect.objectContaining({key:'deductedExpensesOther'})]);});
 it('round trips separate auditable business facts and does not confuse office with home',()=>{const a=answers(),facts=setupFacts(a,[],[]).map((f,i)=>({id:String(i),scope_kind:f.scope,field_key:f.field,status:'active',statement:f.statement,value_text:f.value}));const restored=setupAdditionalFromFacts(facts);expect(restored.paidPremises).toBe('yes');expect(restored.subcontractors).toBe('yes');expect(restored.imports).toBe('no');expect(restored.deductedExpensesOther).toBe('עמלת זירת מכירה');expect(setupFacts({...emptySetup(),...restored},[],facts)).toEqual([]);expect(setupAdditionalValues(a).businessTravelAbroad).toContain('לא');});
 it('replaces a changed answer, records clearing as unknown, and preserves omitted old-client answers',()=>{const facts=setupFacts(answers(),[],[]).map((f,i)=>({id:String(i),scope_kind:f.scope,field_key:f.field,status:'active',statement:f.statement,value_text:f.value}));const changed=setupFacts({...answers(),imports:'yes'},[],facts);expect(changed).toHaveLength(1);expect(changed[0].replaces).toBeTruthy();expect(setupFacts({...answers(),imports:''},[],facts)).toEqual([expect.objectContaining({value:null,state:'unknown'})]);const old:any={...emptySetup()};for(const {key}of ADDITIONAL_SETUP_QUESTIONS){delete old[key];delete old[key+'Other'];}expect(setupFacts(old,[],facts)).toEqual([]);});
 it('rejects malformed choices and oversized other text',()=>{expect(()=>validateSetup({...answers(),imports:'sometimes'})).toThrow();expect(()=>validateSetup({...answers(),importsOther:'x'.repeat(1501)})).toThrow();});
});
