// Preserve exact historical statement labels only for the listed payment IDs.
const previousNames = new Map<string, readonly string[]>();
function remember(ids: string[], names: string[]) {
  for (const id of ids) previousNames.set(id, names);
}

remember(['AV1-20', 'AV2-20', 'AV3-20', 'TA1-27', 'TA2-27', 'TA3-27'], ['שופרסל']);
remember(['AV1-14', 'AV2-14', 'AV3-14'], ['שכר דירה בבית', 'העברה לדניאל לביא – שכ״ד']);
remember(['AV1-05', 'AV2-05', 'AV3-05'], ['After Effects']);
remember(['AV1-38', 'AV2-38', 'AV3-38', 'TA1-45', 'TA2-45', 'TA3-45'], ['לחם וחמאה']);
remember(['AV1-33', 'AV2-33', 'AV3-33'], ['שוק הפרחים', 'פרחי נורית – מוריה']);
remember(['AV1-28', 'AV2-28', 'AV3-28', 'TA1-35', 'TA2-35', 'TA3-35'], ['רב קו']);
remember(['AV1-07', 'AV2-07', 'AV3-07', 'TA1-08', 'TA2-08', 'TA3-08'], ['גיבוי ענן', 'CloudNest Backup']);
remember(['AV1-23', 'AV2-23', 'AV3-23', 'TA2-30'], ['קפה נחל', 'קפה טחנת הקמח']);
remember(['AV1-08', 'AV2-08', 'AV3-08', 'TA1-09', 'TA2-09', 'TA3-09'], ['סיב ביתי', 'בזק – Bfiber']);
remember(['AV1-09', 'AV2-09', 'AV3-09'], ['הנהלת חשבונות', 'איילת רונן – הנהלת חשבונות']);
remember(['AV1-36', 'AV2-36', 'AV3-36'], ['בית מרקחת', 'בית מרקחת נוף ים']);
remember(['AV1-10', 'AV2-10', 'AV3-10', 'TA1-11', 'TA2-11', 'TA3-11'], ['חשמל בבית']);
remember(['AV1-31', 'AV2-31', 'AV3-31', 'TA2-38'], ['קולנוע אור', 'סינמה אורות – לב המפרץ']);
remember(['AV1-26', 'AV2-26', 'AV3-26', 'TA1-33', 'TA2-33', 'TA3-33'], ['מכולת צור']);
remember(['AV1-21', 'AV2-21', 'AV3-21', 'TA1-28', 'TA2-28', 'TA3-28'], ['מאפיית השדרה']);
remember(['AV1-16', 'AV2-16', 'AV3-16', 'TA1-23', 'TA2-23', 'TA3-23'], ['טלפון אישי', 'פלאפון תקשורת']);
remember(['AV1-11', 'AV2-11', 'AV3-11'], ['חוות רינדור']);
remember(['AV1-39', 'AV2-39', 'AV3-39', 'TA1-46', 'TA2-46', 'TA3-46'], ['מעדני העמק']);
remember(['AV1-17', 'AV2-17', 'AV3-17'], ['ביטוח בריאות', 'הראל – ביטוח בריאות']);
remember(['AV1-34', 'AV2-34', 'AV3-34', 'TA1-41', 'TA2-41', 'TA3-41'], ['סופר שכונתי', 'סופר נווה דוד']);
remember(['AV1-18', 'AV2-18', 'AV3-18'], ['מועדון ספורט', 'פיט פלוס – כרמל']);
remember(['AV1-29', 'AV2-29', 'AV3-29', 'TA2-36'], ['ספרי העיר', 'דפדפת ספרים – חורב']);
remember(['AV1-24', 'AV2-24', 'AV3-24'], ['ירקניית השוק', 'הירקן של אבי – תלפיות']);
remember(['AV1-19', 'AV2-19', 'AV3-19'], ['מוזיקה', 'Spotify Premium']);
remember(['AV1-44', 'AV2-44', 'AV3-44'], ['גל סאונד – עריכת קול']);
remember(['AV1-37', 'AV2-37', 'AV3-37', 'TA2-44', 'TA3-44'], ['חנות הבית', 'ביתילי – חוצות המפרץ']);
remember(['AV1-32', 'AV2-32', 'AV3-32', 'TA2-39', 'TA3-39'], ['פלאפל השוק', 'פלאפל האחים עזרא']);
remember(['AV1-27', 'AV2-27', 'AV3-27', 'TA2-34'], ['פיצה בכיכר', 'פיצה רומא – זיו']);
remember(['AV1-13', 'AV2-13'], ['אביזרי וידאו']);
remember(['AV1-40', 'AV2-40', 'AV3-40', 'TA2-47'], ['גלידת גן', 'ג׳לטו לוצ׳יה – מוריה']);
remember(['AV1-35', 'AV2-35', 'AV3-35'], ['קפה גן', 'קפה ברוש – מרכז הכרמל']);
remember(['AV1-30', 'AV2-30', 'AV3-30'], ['המרכול', 'מרקט 24 – אחוזה']);
remember(['AV1-25', 'AV2-25', 'AV3-25', 'TA1-56', 'TA1-32', 'TA2-32', 'TA2-56', 'TA3-32', 'TA3-56'], ['סופר פארם']);
remember(['TA1-05', 'TA2-05', 'TA3-05'], ['משרד משותף בנמל']);
remember(['TA1-55', 'TA2-55', 'TA3-55'], ['מונית העיר']);
remember(['TA1-21', 'TA2-21', 'TA3-21'], ['שכר דירה בבית']);
remember(['TA1-50', 'TA3-50'], ['חנות העיצוב']);
remember(['TA1-06', 'TA2-06', 'TA3-06'], ['AutoCAD']);
remember(['TA1-07', 'TA2-07', 'TA3-07'], ['SketchUp']);
remember(['TA1-40', 'TA2-40', 'TA3-40'], ['שוק הפרחים']);
remember(['TA1-30', 'TA3-30'], ['קפה נחל']);
remember(['TA1-58', 'TA2-58', 'TA3-58'], ['קצביית השוק']);
remember(['TA1-53', 'TA3-53'], ['מסעדת חוף']);
remember(['TA1-10', 'TA2-10', 'TA3-10'], ['הנהלת חשבונות']);
remember(['TA1-43', 'TA2-43', 'TA3-43'], ['בית מרקחת']);
remember(['TA1-38', 'TA3-38'], ['קולנוע אור']);
remember(['TA1-22', 'TA2-22', 'TA3-22'], ['מים בבית']);
remember(['TA1-51', 'TA2-51', 'TA3-51'], ['חניון העיר']);
remember(['TA1-24', 'TA2-24', 'TA3-24'], ['ביטוח בריאות']);
const tamarClubIds = ['TA1-25', 'TA2-25', 'TA3-25'];
remember(tamarClubIds, ['מועדון ספורט', 'פיט פלוס – כרמל']);
remember(['TA1-36', 'TA3-36'], ['ספרי העיר']);
remember(['TA1-15', 'TA2-15', 'TA3-15'], ['מוניות העיר']);
remember(['TA1-31', 'TA2-31', 'TA3-31'], ['ירקניית השוק']);
remember(['TA1-59', 'TA2-59', 'TA3-59'], ['פירות העונה']);
remember(['TA1-26', 'TA2-26', 'TA3-26'], ['מוזיקה']);
remember(['TA1-54'], ['מחסן ספורט']);
remember(['TA1-17', 'TA2-17', 'TA3-17'], ['שליח מהיר']);
remember(['TA1-44'], ['חנות הבית']);
remember(['TA1-39'], ['פלאפל השוק']);
remember(['TA1-34', 'TA3-34'], ['פיצה בכיכר']);
remember(['TA1-57', 'TA2-57', 'TA3-57'], ['מכולת גן']);
remember(['TA1-19', 'TA2-19'], ['ציוד שרטוט']);
remember(['TA1-47', 'TA3-47'], ['גלידת גן']);
remember(['TA1-42', 'TA2-42', 'TA3-42'], ['קפה גן']);
remember(['TA1-37', 'TA2-37', 'TA3-37'], ['המרכול']);
remember(['TA1-60', 'TA3-60'], ['קפה שחר']);
remember(['TA2-60'], ['קפה שחר', 'שחר רוסטרס – חיפה']);
remember(['TA2-50'], ['חנות העיצוב', 'לוטם הום דיזיין']);
remember(['TA2-53'], ['מסעדת חוף', 'טברנה סאלינה – בת גלים']);
remember(['TA2-54', 'TA3-54'], ['מחסן ספורט', 'ספרינט ספורט – גרנד קניון']);

export function matchesWebinarMerchant(id: string, current: string, actual: string) {
  return !!actual && (actual === current || previousNames.get(id)?.includes(actual) === true);
}

// Presentation only. Existing cache rows keep their exact names for writes.
export function webinarMerchantLabel(uid: string, id: string, name: string) {
  return uid === 'onboarding-demo-licensed-v1' && tamarClubIds.includes(id) && previousNames.get(id)?.includes(name)
    ? 'גלי הכרמל – מועדון ספורט' : name;
}

// Called only after owner verification. Keep the original rows for grouping,
// fingerprints and writes. A merchant string alone never identifies a payment.
export async function webinarDisplayLabels(
  db: { query(sql: string, params: any[]): Promise<any[]> },
  owner: string, business: string, names: string[],
) {
  const items = new Map<string, string>();
  const cache = new Map<number, string>();
  if (owner === 'onboarding-demo-licensed-v1' && names.some(name => previousNames.get(tamarClubIds[0])?.includes(name))) {
    const rows = await db.query(
      `SELECT c.id AS cacheId, i.id AS itemId, c.externalTransactionId AS fixtureId
       FROM full_transactions_cache c LEFT JOIN agent_auto_items i ON i.owner_uid=c.userId
         AND i.business_number=c.businessNumber AND i.external_id=c.externalTransactionId
       WHERE c.userId=? AND c.businessNumber=? AND c.externalTransactionId IN (?,?,?)`,
      [owner, business, ...tamarClubIds],
    );
    for (const row of rows) {
      if (row.itemId) items.set(row.itemId, row.fixtureId);
      cache.set(Number(row.cacheId), row.fixtureId);
    }
  }
  return {
    group(ids: string[], name: string) {
      const labels = ids.map(id => webinarMerchantLabel(owner, items.get(id), name));
      return labels.every(label => label === labels[0]) ? labels[0] : name;
    },
    payment<T extends {id: number; merchantName: string}>(row: T): T {
      const merchantName = webinarMerchantLabel(owner, cache.get(Number(row.id)), row.merchantName);
      return merchantName === row.merchantName ? row : {...row, merchantName};
    },
  };
}
