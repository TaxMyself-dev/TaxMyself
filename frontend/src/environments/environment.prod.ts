export const environment = {
  enableAiOnboardingForAllEntitledOwners: false,
  production: true,
  enableDevTools: false,
  // Turn on only after SMS MFA, billing, the Israel SMS region policy and
  // authorized production domains are configured in Identity Platform and the
  // existing-user rollout has been announced.
  requireMfa: false,
  apiUrl: 'https://taxmys16elf-prod-tau7bgxb3q-zf.a.run.app/',
  /**
   * CardCom Open Fields embedded change-payment-method dialog.
   * Disabled in production until CardCom confirms CreateTokenOnly support and
   * terminal enablement for Open Fields — the redirect flow is used meanwhile.
   */
  firebase: {
    apiKey: "AIzaSyAd1L-ZpbvU_rLSEin0_MjvzZQYfNX51i0",
    authDomain: "taxmyself-prod.firebaseapp.com",
    projectId: "taxmyself-prod",
    storageBucket: "taxmyself-prod.appspot.com",
    messagingSenderId: "146140406969",
    appId: "1:146140406969:web:4b9777e99586bab08c6768",
    measurementId: "G-6FXDETL8H1"
  },
};
