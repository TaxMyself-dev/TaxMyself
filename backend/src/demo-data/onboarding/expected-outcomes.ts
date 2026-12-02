/** Test-only expectations. Never import into runtime seed/import or agent inputs. */
export const ONBOARDING_EXPECTATIONS = {
  exempt: [
    'business',
    'business',
    'business',
    'business',
    'business',
    'business',
    'business',
    'business',
  ],
  licensed: [
    'business',
    'business',
    'private',
    'business',
    'private',
    'private',
    'clarify',
    'clarify',
    'clarify',
    'clarify',
    'private',
    'clarify',
  ],
} as const;
