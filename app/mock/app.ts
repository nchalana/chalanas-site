export const initializeApp = (cfg: unknown) => ({ options: cfg });
export type FirebaseApp = ReturnType<typeof initializeApp>;
