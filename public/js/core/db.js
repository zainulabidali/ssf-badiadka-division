import {
  collection,
  doc,
  getDoc,
  getDocs,
  query,
  where,
  orderBy,
  limit,
  startAfter,
  addDoc,
  setDoc,
  updateDoc,
  deleteDoc,
  serverTimestamp,
  writeBatch,
  runTransaction,
} from "https://www.gstatic.com/firebasejs/13.5.1/firebase-firestore.js";
import { httpsCallable } from "https://www.gstatic.com/firebasejs/13.5.1/firebase-functions.js";
import { db, functions, CLOUD_FUNCTIONS_ENABLED } from "../config/firebase-config.js";

// Deduplicate concurrent identical reads in-flight
const inflight = new Map();

export async function dedupedRead(key, fetcher) {
  if (inflight.has(key)) return inflight.get(key);
  const p = Promise.resolve()
    .then(fetcher)
    .finally(() => inflight.delete(key));
  inflight.set(key, p);
  return p;
}

export async function callFunction(name, data = {}) {
  const fn = httpsCallable(functions, name);
  const res = await fn(data);
  return res.data;
}

export async function auditAction(action, targetType, targetId, details = {}) {
  if (!CLOUD_FUNCTIONS_ENABLED) return;
  try {
    await callFunction("writeAuditLog", { action, targetType, targetId, details });
  } catch (err) {
    console.warn("Audit log skipped:", err?.message || err);
  }
}

export {
  db,
  collection,
  doc,
  getDoc,
  getDocs,
  query,
  where,
  orderBy,
  limit,
  startAfter,
  addDoc,
  setDoc,
  updateDoc,
  deleteDoc,
  serverTimestamp,
  writeBatch,
  runTransaction,
};
