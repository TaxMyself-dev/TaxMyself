'use strict';
// Offline fixture/schema checks only. No model, credentials, database or app server.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '../../..');
const read = name => JSON.parse(fs.readFileSync(path.join(__dirname, name), 'utf8'));
const { cases } = read('cases.json');
for(const file of ['skill.he.md','output.schema.json'])assert.equal(fs.readFileSync(path.join(__dirname,file),'utf8'),fs.readFileSync(path.join(root,'backend/src/assets/business-understanding',file),'utf8'),'Bundled contract differs: '+file);
const ids = new Set();
const statuses = { ready: 0, clarification_needed: 0, unresolved: 0 };
assert.equal(cases.length, 19, 'Review scope changed: update the documented batch deliberately');
for (const item of cases) {
  assert(!ids.has(item.id), 'Duplicate case ID: ' + item.id); ids.add(item.id);
  assert.equal(item.synthetic, true);
  assert(['development', 'reserved'].includes(item.split));
  const { sources, askedQuestions, clarificationBudgetRemaining: budget, userDeferred } = item.input;
  assert(Array.isArray(sources) && sources.length);
  assert(Array.isArray(askedQuestions) && askedQuestions.every(q => typeof q === 'string' && q.trim()));
  assert(Number.isInteger(budget) && budget >= 0 && budget <= 2);
  assert(askedQuestions.length + budget <= 2, 'Inconsistent clarification budget: ' + item.id);
  assert.equal(typeof userDeferred, 'boolean');
  const sourceMap = new Map();
  for (const source of sources) {
    assert(typeof source.id === 'string' && source.id && !sourceMap.has(source.id));
    assert(['registration', 'fixed_answer', 'narrative', 'clarification'].includes(source.kind));
    assert(typeof source.text === 'string' && source.text.trim());
    sourceMap.set(source.id, source.text);
  }
  const expected = item.expected;
  assert(Object.hasOwn(statuses, expected.status)); statuses[expected.status]++;
  assert(expected.requiredFacts.length && expected.forbiddenClaims.length && expected.notes);
  for (const fact of expected.requiredFacts) {
    assert(fact.dimension && fact.meaning && fact.evidence.length);
    for (const evidence of fact.evidence) {
      assert(sourceMap.has(evidence.sourceId), 'Unknown evidence source in ' + item.id);
      assert(evidence.quote && sourceMap.get(evidence.sourceId).includes(evidence.quote), 'Quote mismatch in ' + item.id);
    }
  }
  if (expected.status === 'clarification_needed') {
    assert(!userDeferred && budget > 0, 'Question not allowed: ' + item.id);
    assert(expected.question?.mustResolve && expected.question.mustNotAsk.length);
  } else assert.equal(expected.question, null);
  if (expected.status === 'unresolved') assert(userDeferred || budget === 0);
}
assert.equal(cases.filter(c => c.split === 'development').length, 16);
assert.equal(cases.filter(c => c.split === 'reserved').length, 3);
assert(statuses.ready && statuses.clarification_needed && statuses.unresolved);
const AjvModule = require(path.join(root, 'backend/node_modules/ajv'));
const Ajv = AjvModule.default || AjvModule;
const ajv = new Ajv({ allErrors: true, strict: false });
const schema = read('output.schema.json');
assert(ajv.validateSchema(schema), JSON.stringify(ajv.errors));
const validate = ajv.compile(schema);
const ready = {status:'ready', summary:'יועץ משכנתאות העובד מהבית.', facts:[{id:'f1', dimension:'activity', value:'ייעוץ משכנתאות', origin:'explicit', state:'supported', evidence:[{sourceId:'activity',quote:'יועץ משכנתאות'}]}], unknowns:[],issues:[],question:null};
assert(validate(ready), JSON.stringify(validate.errors));
assert(!validate({...ready, question:{text:'באיזה תחום?',issueIds:['i1']}}), 'Ready cannot carry a question');
assert(!validate({...ready,status:'clarification_needed'}), 'Clarification needs a material issue and a question');
const issue={id:'i1',kind:'ambiguity',factIds:[],description:'תחום הייעוץ חסר',whyItMatters:'לא ניתן לזהות את השירות',evidence:[{sourceId:'activity',quote:'יועץ'}]};
assert(validate({...ready,status:'clarification_needed',issues:[issue],question:{text:'באיזה תחום אתה מייעץ?',issueIds:['i1']}}));
assert(validate({...ready,status:'unresolved',issues:[issue]}));
assert(!validate({...ready,confidence:0.99}), 'Unexpected fields must be rejected');
console.log(JSON.stringify({fixtureValidation:'passed',schemaValidation:'passed',cases:cases.length,development:16,reserved:3,expectedStatuses:statuses,modelCalls:0,modelQuality:'NOT_EVALUATED'},null,2));
