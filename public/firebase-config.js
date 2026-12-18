// Firebase setup for chalanas.in
import { initializeApp } from "https://www.gstatic.com/firebasejs/11.6.0/firebase-app.js";
import { getAuth } from "https://www.gstatic.com/firebasejs/11.6.0/firebase-auth.js";

const firebaseConfig = {
  apiKey: "AIzaSyB_9YOA2wRmiJo5KGkfSVoc9IWu1fQ0E0E",
  authDomain: "chalanas-site.firebaseapp.com",
  projectId: "chalanas-site",
  storageBucket: "chalanas-site.firebasestorage.app",
  messagingSenderId: "156404230490",
  appId: "1:156404230490:web:e0e4297279f2a296426b63"
};

export const app = initializeApp(firebaseConfig);
export const auth = getAuth(app);
