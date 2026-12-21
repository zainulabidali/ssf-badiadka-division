import { initializeApp } from "https://www.gstatic.com/firebasejs/13.5.1/firebase-app.js";
import { initializeFirestore } from "https://www.gstatic.com/firebasejs/13.5.1/firebase-firestore.js";
import { getAuth, setPersistence, browserLocalPersistence } from "https://www.gstatic.com/firebasejs/13.5.1/firebase-auth.js";
import { getStorage } from "https://www.gstatic.com/firebasejs/13.5.1/firebase-storage.js";
import { getFunctions } from "https://www.gstatic.com/firebasejs/13.5.1/firebase-functions.js";
import {
  initializeAppCheck,
  ReCaptchaV3Provider,
  getToken as getAppCheckTokenRaw,
} from "https://www.gstatic.com/firebasejs/13.5.1/firebase-app-check.js";

export const firebaseConfig = {
  apiKey: "AIzaSyBHBRZbGND45MHni7lfsiZxQtWB6BKyFxw",
  authDomain: "ssf-badiadka-division.firebaseapp.com",
  projectId: "ssf-badiadka-division",
  storageBucket: "ssf-badiadka-division.firebasestorage.app",
  messagingSenderId: "123029077919",
  appId: "1:123029077919:web:e5a0069175aadd619a47aa",
  measurementId: "G-8263K3P1BT",
};

export const DIVISION_ID = "badiyadukka";
export const FUNCTIONS_REGION = "asia-south1";
// Set to true after upgrading to Firebase Blaze plan and running `firebase deploy --only functions`
export const CLOUD_FUNCTIONS_ENABLED = false;
export const SUBMIT_ENDPOINT = `https://${FUNCTIONS_REGION}-${firebaseConfig.projectId}.cloudfunctions.net/submitRegistration`;

// Set your reCAPTCHA v3 site key in Firebase Console -> App Check to enable client App Check
export const RECAPTCHA_SITE_KEY = "";

export const app = initializeApp(firebaseConfig);
export const db = initializeFirestore(app, {
  experimentalAutoDetectLongPolling: true,
});
export const auth = getAuth(app);
setPersistence(auth, browserLocalPersistence).catch(() => {});
export const storage = getStorage(app);
export const functions = getFunctions(app, FUNCTIONS_REGION);

let appCheckInstance = null;
if (RECAPTCHA_SITE_KEY) {
  appCheckInstance = initializeAppCheck(app, {
    provider: new ReCaptchaV3Provider(RECAPTCHA_SITE_KEY),
    isTokenAutoRefreshEnabled: true,
  });
}

export async function getAppCheckHeader() {
  if (!appCheckInstance) return {};
  try {
    const res = await getAppCheckTokenRaw(appCheckInstance, false);
    return res?.token ? { "X-Firebase-AppCheck": res.token } : {};
  } catch {
    return {};
  }
}
