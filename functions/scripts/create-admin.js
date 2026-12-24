const { initializeApp, applicationDefault } = require("firebase-admin/app");
const { getAuth } = require("firebase-admin/auth");
const { FieldValue, getFirestore } = require("firebase-admin/firestore");
const { makeEmployeeId, makeTemporaryPassword, employeeLoginEmail } = require("../credentials");

async function main() {
  const name = process.argv.slice(2).join(" ").trim();
  const projectId = process.env.GOOGLE_CLOUD_PROJECT;
  if (!name || !projectId) {
    throw new Error('Usage: GOOGLE_CLOUD_PROJECT=your-project npm run create-admin -- "Admin Name"');
  }
  initializeApp({ credential: applicationDefault(), projectId });
  const auth = getAuth();
  const password = makeTemporaryPassword();
  let user;
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const employeeId = makeEmployeeId();
    try {
      user = await auth.createUser({
        email: employeeLoginEmail(employeeId),
        password,
        displayName: name,
        emailVerified: false
      });
      await auth.setCustomUserClaims(user.uid, { employeeId, admin: true });
      await getFirestore().collection("employees").doc(user.uid).set({
        employeeId,
        name,
        contactEmail: "",
        phone: "",
        active: true,
        role: "admin",
        createdAt: FieldValue.serverTimestamp()
      });
      console.log("\nDetonix administrator created. Save these credentials now; the password is not stored for display.");
      console.log(`Employee ID: ${employeeId}`);
      console.log(`Temporary password: ${password}`);
      console.log("Sign in at the deployed Detonix site and share this password securely with the administrator.");
      return;
    } catch (error) {
      if (error.code === "auth/email-already-exists") continue;
      if (user) {
        await auth.deleteUser(user.uid).catch((cleanupError) => {
          console.error(`Could not clean up incomplete admin account ${user.uid}: ${cleanupError.message}`);
        });
      }
      throw error;
    }
  }
  throw new Error("Could not generate an unused administrator ID. Try again.");
}

main().catch((error) => {
  console.error(error.message || error);
  process.exitCode = 1;
});
