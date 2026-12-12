/** Product-only summaries of stored action inputs. No raw tool JSON or inferred values. */
export interface ActionCard { title: string; confirm: string; description: string; fields: {label: string; value: string}[]; supported: boolean; }
const contacts: Record<string,string> = {name:'שם',id:'ת״ז / ח״פ',phone:'טלפון',email:'אימייל',address:'כתובת'};
const titles: Record<string,[string,string,string]> = {
 createClient:['הוספת לקוח','הוסף לקוח','הלקוח יישמר ברשימת הלקוחות שלך.'],
 updateClient:['עדכון פרטי לקוח','שמור שינויים','רק הפרטים המוצגים ישתנו. מסמכים קיימים לא ישתנו.'],
 classifyTransaction:['סיווג תנועה','אשר סיווג','יש לבדוק את פרטי הסיווג לפני האישור.'],
 sendEmail:['שליחת אימייל','שלח אימייל','האימייל יישלח לנמען המוצג.'],
 createTrackingTask:['יצירת מעקב','צור מעקב',''],updateTrackingTask:['עדכון מעקב','שמור שינויים',''],
 deleteTrackingTasks:['מחיקת מעקבים','מחק מעקבים','המחיקה קבועה.'],
 updateUserSettings:['עדכון הגדרות','שמור הגדרות',''],saveAgentMemory:['שמירת העדפה','שמור העדפה','']
};
const labels:Record<string,string> = {...contacts,to:'נמען',subject:'נושא',body:'תוכן',sentence:'תיאור',title:'שם',status:'מצב',priority:'עדיפות',sources:'מקורות',scanFrequency:'תדירות',alerts:'התראות',content:'תוכן',kind:'סוג',accountKind:'סוג חשבון',website:'אתר',languages:'שפות',writingStyle:'סגנון כתיבה',offer:'הצעה',seeking:'חיפוש',notRelevant:'לא רלוונטי',areas:'תחומים'};
const record=(value:unknown):Record<string,unknown> => value && typeof value==='object' && !Array.isArray(value) ? value as Record<string,unknown> : {};
const display=(value:unknown):string => value === '' ? 'ללא ערך' : typeof value==='string' ? value : typeof value==='number' ? String(value) : typeof value==='boolean' ? (value?'כן':'לא') : Array.isArray(value) ? value.filter(v=>typeof v==='string').join(' · ') : '';
type CardMessage = {role:string;parts:readonly {type:string}[]};
function customerName(clientRowId:unknown,messages:readonly CardMessage[]):string|null {
 for(const message of [...messages].reverse()) {
  if(message.role!=='assistant')continue;
  for(const part of [...message.parts].reverse()) {
   const tool=part as {type:string;state?:string;output?:unknown};
   if(tool.type!=='tool-listClients'||tool.state!=='output-available')continue;
   const clients=record(tool.output)['clients'];if(!Array.isArray(clients))continue;
   const match=clients.map(record).find(client=>client['clientRowId']===clientRowId);
   if(typeof match?.['name']==='string' && match['name'].trim())return match['name'];
  }
 }
 return null;
}
export function actionCard(part:{type:string},messages:readonly CardMessage[]=[]):ActionCard {
 const tool=part as {type:string;input?:unknown}; const name=tool.type.replace(/^tool-/,''); const input=record(tool.input), changes=record(input['changes']), before=record(input['expected']);
 const definition=titles[name]; const fields:{label:string;value:string}[]=[];
 const values=name==='updateClient'||name==='updateUserSettings'?changes:input;
 for(const [key,value] of Object.entries(values)) {
  if(!labels[key] || value===undefined || value===null)continue;
  const next=display(value); if(!next)continue;
  fields.push({label:labels[key],value:name==='updateClient'?`${display(before[key] ?? '')} ← ${next}`:next});
 }
 if(name==='deleteTrackingTasks' && Array.isArray(input['taskIds'])) fields.push({label:'מספר מעקבים למחיקה',value:String(input['taskIds'].length)});
 const targetName=name==='updateClient' ? customerName(input['clientRowId'],messages) || (typeof before['name']==='string' && before['name'].trim() ? before['name'] : null) : null;
 if(targetName)fields.unshift({label:'לקוח',value:targetName});
 const supported=!!definition && (name==='classifyTransaction'||fields.length>0) && (name!=='updateClient'||!!targetName);
 return {title:definition?.[0]??'בקשת פעולה',confirm:definition?.[1]??'אישור פעולה',description:supported?definition[2]:'אין כאן מספיק פרטים לבדיקה. יש לבקש הצעה מפורטת לפני ביצוע.',fields,supported};
}
