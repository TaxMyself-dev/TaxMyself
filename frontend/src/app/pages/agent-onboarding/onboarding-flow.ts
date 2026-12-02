export const INTRO_STEPS = [
  {
    key: "activity",
    options: [
      "שירותי עיצוב",
      "ייעוץ",
      "צילום והפקה",
      "פיתוח ותוכנה",
      "טיפול ואימון",
    ],
  },
  { key: "business_stage", options: ["פעיל", "בהקמה", "לא פעיל כרגע"] },
  { key: "workplace", options: ["מהבית", "ממשרד", "בשטח", "בשילוב"] },
  { key: "vehicle", options: ["יש שימוש עסקי ברכב", "אין שימוש עסקי ברכב"] },
  { key: "employees", options: ["יש עובדים", "אין עובדים"] },
  { key: "partners", options: ["יש שותפים", "אין שותפים"] },
  { key: "international", options: ["יש פעילות בחו״ל", "אין פעילות בחו״ל"] },
] as const;
