#!/usr/bin/env node
"use strict";

/**
 * Idempotent Initial Super Admin Provisioning Script
 *
 * Prerequisites:
 *   1. The target user must already exist in Firebase Authentication.
 *   2. Provide Firebase Admin credentials via GOOGLE_APPLICATION_CREDENTIALS
 *      (service account JSON) or `gcloud auth application-default login`.
 *
 * Usage:
 *   node scripts/init-super-admin.js --email jkjack203@gmail.com --name "Super Admin"
 */

const admin = require("firebase-admin");

function parseArgs(argv) {
  const args = {};
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--email" && argv[i + 1]) {
      args.email = argv[++i];
    } else if (arg.startsWith("--email=")) {
      args.email = arg.slice("--email=".length);
    } else if (arg === "--name" && argv[i + 1]) {
      args.name = argv[++i];
    } else if (arg.startsWith("--name=")) {
      args.name = arg.slice("--name=".length);
    }
  }
  return args;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const targetEmail = String(args.email || process.env.SUPER_ADMIN_EMAIL || "jkjack203@gmail.com")
    .trim()
    .toLowerCase();

  if (!targetEmail || !targetEmail.includes("@")) {
    console.error("Error: A valid --email is required.");
    process.exit(1);
  }

  if (!admin.apps.length) {
    admin.initializeApp({
      projectId: process.env.GCLOUD_PROJECT || process.env.GOOGLE_CLOUD_PROJECT || "ssf-badiadka-division",
    });
  }

  const db = admin.firestore();

  // 1. Obtain the exact UID from Firebase Authentication (never invent or hardcode UID).
  let userRecord;
  try {
    userRecord = await admin.auth().getUserByEmail(targetEmail);
  } catch (err) {
    console.error(
      `Error: Could not find Firebase Authentication user for "${targetEmail}". ` +
        "Create the user in Firebase Console -> Authentication first."
    );
    process.exit(1);
  }

  const uid = userRecord.uid;
  const adminRef = db.collection("adminUsers").doc(uid);

  // 2. Idempotency & anti-overwrite check.
  const existingUserSnap = await adminRef.get();
  if (existingUserSnap.exists) {
    console.log(
      `adminUsers/${uid} already exists (role=${existingUserSnap.data()?.role}, active=${existingUserSnap.data()?.active}). ` +
        "Skipping creation to avoid overwriting existing data."
    );
    return;
  }

  const existingSuperAdminSnap = await db
    .collection("adminUsers")
    .where("role", "==", "super_admin")
    .limit(1)
    .get();

  if (!existingSuperAdminSnap.empty) {
    console.error(
      `Error: An initial super_admin already exists (adminUsers/${existingSuperAdminSnap.docs[0].id}). ` +
        "Use the manageAdminRole Cloud Function as an existing Super Admin to add more admins."
    );
    process.exit(1);
  }

  const adminName = String(args.name || userRecord.displayName || "Super Admin").trim();
  const now = admin.firestore.FieldValue.serverTimestamp();

  // 3. Create adminUsers/{AUTH_UID} and sync custom claims.
  await adminRef.set({
    email: userRecord.email || targetEmail,
    name: adminName,
    role: "super_admin",
    active: true,
    createdAt: now,
    updatedAt: now,
  });

  await admin.auth().setCustomUserClaims(uid, {
    role: "super_admin",
    active: true,
  });

  console.log(`Initial Super Admin provisioned successfully at adminUsers/${uid} for ${userRecord.email}.`);
}

main().catch((err) => {
  console.error("Failed to initialize Super Admin:", err.message || err);
  process.exit(1);
});
