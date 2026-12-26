interface PricingPlan {
  name: string;
  monthlyPrice: number;
  featured: boolean;
  connections: number | null;
  includesSmart: boolean;
  businesses: number;
  documents: number;
  invoices: number;
  features: string[];
}

export const pricingPlans: PricingPlan[] = [
  {
    name: 'Start',
    monthlyPrice: 69,
    featured: false,
    connections: 1,
    includesSmart: false,
    businesses: 1,
    documents: 0,
    invoices: 100,
    features: ['בנקאות פתוחה לחשבון בנק אחד', 'חיבור כרטיס אשראי אחד', 'ניהול הכנסות והוצאות'],
  },
  {
    name: 'Smart',
    monthlyPrice: 109,
    featured: true,
    connections: null,
    includesSmart: true,
    businesses: 2,
    documents: 100,
    invoices: 300,
    features: [
      'חיבור בנקים וכרטיסי אשראי ללא הגבלה',
      'איסוף חשבוניות אוטומטי מהמייל',
      'התאמת חשבוניות לתנועות בעזרת AI',
    ],
  },
  {
    name: 'Pro',
    monthlyPrice: 169,
    featured: false,
    connections: null,
    includesSmart: true,
    businesses: 4,
    documents: 500,
    invoices: 800,
    features: ['כל מה שכלול ב־Smart', 'חיבור בנקים וכרטיסי אשראי ללא הגבלה', 'מכסות מוגדלות להפקה ולפענוח'],
  },
];

export const comparison = [
  { label: 'עסקים', value: (p: PricingPlan) => p.businesses },
  { label: 'מסמכים להפקה בחודש', value: (p: PricingPlan) => p.documents || '—' },
  { label: 'חשבוניות לפענוח בחודש', value: (p: PricingPlan) => p.invoices },
  { label: 'חשבונות בנק בבנקאות פתוחה', value: (p: PricingPlan) => p.connections ?? 'ללא הגבלה' },
  { label: 'כרטיסי אשראי', value: (p: PricingPlan) => p.connections ?? 'ללא הגבלה' },
  { label: 'הפקת חשבוניות וקבלות', value: (p: PricingPlan) => p.documents ? 'כן' : 'לא' },
  { label: 'ניהול הכנסות והוצאות', value: () => 'כן' },
  { label: 'העלאה ידנית ופענוח חשבוניות', value: () => 'כן' },
  { label: 'איסוף חשבוניות מהמייל', value: (p: PricingPlan) => p.includesSmart ? 'כן' : '—' },
  { label: 'התאמות אוטומטיות ו־AI', value: (p: PricingPlan) => p.includesSmart ? 'כן' : '—' },
  { label: 'הכנת דוחות מע״מ והגשה עצמאית לעוסק מורשה', value: (p: PricingPlan) => p.includesSmart ? 'כן' : '—' },
  { label: 'מענה מקצועי לשאלות שוטפות', value: (p: PricingPlan) => p.includesSmart ? 'כן' : '—' },
];
