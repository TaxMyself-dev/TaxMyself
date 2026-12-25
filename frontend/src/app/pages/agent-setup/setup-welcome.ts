const business = { title: 'הכרנו את העסק', text: 'שמרנו את הפרטים על הפעילות ועל ההוצאות השוטפות.' };
const invoices = { title: 'נחפש חשבוניות', text: 'נחבר תיבת מייל כדי למצוא חשבוניות שמתאימות לתשלומים.' };

export const welcomeBenefits = [
  { title: 'נכיר את העסק', text: 'כמה שאלות על תחום הפעילות ועל ההוצאות השוטפות.' },
  { title: 'נזהה הוצאות עסקיות', text: 'אחרי חיבור הבנק נבדוק את התנועות ונציג מה מצאנו.' },
  { title: 'נחפש חשבוניות', text: 'נחבר תיבת מייל כדי לחפש מסמכים שמתאימים לתשלומים.' },
];

// Display order follows the header. Banking and results share the middle card.
export const returnScreens = [
  {
    completed: 'כבר התחלנו להכיר את העסק שלך.',
    next: 'נמשיך', highlight: 'מהשאלה שבה עצרת.',
    action: 'בואו נמשיך מאיפה שעצרנו', active: 0,
    benefits: [
      { title: 'נכיר את העסק', text: 'נשלים כמה פרטים על הפעילות ועל ההוצאות השוטפות.' },
      welcomeBenefits[1], invoices,
    ],
  },
  {
    completed: 'כבר הכרנו את העסק שלך.',
    next: 'עכשיו נחבר את הבנק כדי', highlight: 'לזהות הוצאות עסקיות.',
    action: 'בואו נמשיך מאיפה שעצרנו', active: 1,
    benefits: [business, { title: 'נחבר את הבנק', text: 'החיבור הוא לצפייה בלבד ומאפשר לזהות תשלומים של העסק.' }, invoices],
  },
  {
    completed: 'כבר הכרנו את העסק שלך וחיברנו את הבנק.',
    next: 'עכשיו נראה', highlight: 'אילו הוצאות עסקיות מצאנו.',
    action: 'בואו נמשיך מאיפה שעצרנו', active: 1,
    benefits: [business, { title: 'נבדוק את התוצאות', text: 'נראה אילו תשלומים זוהו כהוצאות עסקיות וכמה אפשר לחסוך.' }, invoices],
  },
  {
    completed: 'כבר זיהינו את ההוצאות העסקיות שלך.',
    next: 'נשאר לחבר את המייל כדי', highlight: 'לחפש חשבוניות חסרות.',
    action: 'בואו נמשיך מאיפה שעצרנו', active: 2,
    benefits: [business, { title: 'בדקנו את התנועות', text: 'זיהינו תשלומים שעשויים להיות הוצאות של העסק.' }, invoices],
  },
];
